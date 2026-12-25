const express = require('express');
const { pool, withTransaction } = require('../db');
const { TRANSACTION_TYPES, getTypeCache } = require('../transactionTypes');
const { SPLIT_ALLOCATIONS_BY_TRANSACTION } = require('../queries');
const { releaseTransactions } = require('../reconciliations');
const {
  asyncRoute, ok, created, badRequest, notFound,
  getFieldType, normalizeValue, valuesAreEqual,
  resolveCategoryNameOrIdToId, buildSetClause,
  groupAllocationsByTransaction, rescaleAllocations, calculateSplitAllocations,
} = require('../helpers');

const router = express.Router();
const SHARED = TRANSACTION_TYPES.shared;

/**
 * Bring a transaction's split allocations back in line with its amount. Per-user
 * totals are summed from the allocations, so this must run (in the same DB
 * transaction) whenever a transaction's amount changes.
 * Returns the refreshed allocations, or undefined when the transaction has none.
 */
async function syncAllocationsToAmount(client, cfg, transactionId, amount) {
  const typeId = (await getTypeCache(client)).transactionTypesByCode.get(cfg.code)?.id;
  const { rows } = await client.query(SPLIT_ALLOCATIONS_BY_TRANSACTION, [typeId, transactionId]);
  if (!rows.length) return undefined;

  const amounts = rescaleAllocations(rows, parseFloat(amount) || 0);
  await client.query(
    `UPDATE transaction_split_allocations tsa SET amount = v.amount
       FROM UNNEST($1::int[], $2::numeric[]) AS v(id, amount)
      WHERE tsa.id = v.id`,
    [rows.map((r) => r.allocation_id), amounts],
  );
  const updated = rows.map((r, i) => ({ ...r, amount: amounts[i] }));
  return groupAllocationsByTransaction(updated)[transactionId];
}

/**
 * Assign whole transactions to one user each, as choosing that user for their label does.
 * @param {Array<{ transactionId, amount, userId }>} assignments
 */
async function assignToUsers(client, cfg, assignments) {
  if (!assignments.length) return;
  const { rows: activeUsers } = await client.query("SELECT id FROM users WHERE is_active AND username <> 'default'");
  const activeIds = new Set(activeUsers.map((u) => u.id));
  if (assignments.some((a) => !activeIds.has(a.userId))) {
    throw Object.assign(new Error('The user to assign is not an active user of this app'), { status: 400 });
  }

  const { transactionTypesByCode, splitTypesByCode } = await getTypeCache(client);
  const splitType = splitTypesByCode.get('equal');
  for (const { transactionId, amount, userId } of assignments) {
    const [allocation] = calculateSplitAllocations(parseFloat(amount), splitType, [{ id: userId }]);
    const { rows: [config] } = await client.query(
      `INSERT INTO transaction_split_configs (transaction_id, transaction_type_id, split_type_id)
       VALUES ($1, $2, $3) RETURNING id`, [transactionId, transactionTypesByCode.get(cfg.code).id, splitType.id],
    );
    await client.query(
      'INSERT INTO transaction_split_allocations (split_id, user_id, amount, percentage) VALUES ($1, $2, $3, $4)',
      [config.id, allocation.user_id, allocation.amount, allocation.percentage],
    );
  }
}

/** Whether a transaction is assigned to anyone, through a split config or an old-style label. */
async function isAssigned(client, cfg, transaction) {
  if (transaction.label) return true;
  const typeId = (await getTypeCache(client)).transactionTypesByCode.get(cfg.code).id;
  const { rows } = await client.query(
    'SELECT 1 FROM transaction_split_configs WHERE transaction_id = $1 AND transaction_type_id = $2', [transaction.id, typeId],
  );
  return rows.length > 0;
}

/* ================================================================== */
/* Shared transactions – bespoke routes kept for API compatibility     */
/* ================================================================== */

/** GET /transactions – field-selection + simple equality filters */
router.get('/transactions', asyncRoute(async (req, res) => {
  const allowed = SHARED.allowedFields;
  const fields = req.query.fields
    ? req.query.fields.split(',').map((f) => f.trim()).filter((f) => allowed.includes(f)).join(', ') || '*'
    : '*';

  const filters = [];
  const values = [];
  for (const [k, v] of Object.entries(req.query)) {
    if (k !== 'fields' && allowed.includes(k)) {
      filters.push(`${k} = $${filters.length + 1}`);
      values.push(v);
    }
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const { rows } = await pool.query(`SELECT ${fields} FROM ${SHARED.view} ${where}`, values);
  res.json(rows);
}));

/** PUT /transactions/bulk-update-mark – marking as unpaid also takes the transactions out of their reconciliations */
router.put('/transactions/bulk-update-mark', asyncRoute(async (req, res) => {
  const { transaction_ids, mark_value, date_from, date_to, filters } = req.body;
  if (mark_value === undefined || mark_value === null) {
    return badRequest(res, 'mark_value is required and must be a boolean (true/false)');
  }
  const markBoolean = Boolean(mark_value);

  const conds = [];
  const params = [];
  const push = (sql, val) => { params.push(val); conds.push(sql.replace('?', `$${params.length}`)); };

  if (Array.isArray(transaction_ids) && transaction_ids.length) {
    push('id = ANY(?::bigint[])', transaction_ids.map((id) => parseInt(id, 10)));
  }
  if (date_from) push('date >= ?', date_from);
  if (date_to)   push('date <= ?', date_to);
  if (filters && typeof filters === 'object') {
    for (const [k, v] of Object.entries(filters)) {
      if (SHARED.allowedFields.includes(k) && k !== 'mark') push(`${k} = ?`, v);
    }
  }
  if (!conds.length) {
    return badRequest(res, 'At least one filter condition is required (transaction_ids, date_from, date_to, or filters)');
  }

  const result = await withTransaction(async (client) => {
    const where = conds.join(' AND ');
    const { rows: matching } = await client.query(
      `SELECT id, date, description, amount, mark FROM ${SHARED.table} WHERE ${where}`, params,
    );
    if (!matching.length) return { updated: [], matching, changed: 0 };

    const toChange = matching.filter((t) => t.mark !== markBoolean);
    if (!toChange.length) return { updated: [], matching, changed: 0, optimized: true };

    const { rows: updated } = await client.query(
      `UPDATE ${SHARED.table} SET mark = $${params.length + 1}
        WHERE ${where} AND mark IS DISTINCT FROM $${params.length + 1}
        RETURNING id, date, description, amount, mark`,
      [...params, markBoolean],
    );
    const reconciliations = markBoolean ? undefined : await releaseTransactions(client, updated.map((t) => t.id));
    return { updated, matching, changed: updated.length, reconciliations };
  });

  if (!result.matching.length) {
    return res.json({ success: true, message: 'No transactions found matching the specified criteria', updated_count: 0, transactions: [] });
  }
  if (result.optimized) {
    return res.json({
      success: true, updated_count: 0, optimized: true, transactions: result.matching,
      message: `All ${result.matching.length} matching transactions already have mark=${markBoolean}`,
    });
  }
  console.log(`✅ Bulk updated ${result.changed} transactions with mark=${markBoolean}`);
  res.json({
    success: true,
    message: `Successfully updated ${result.changed} transactions`,
    updated_count: result.changed,
    mark_value: markBoolean,
    transactions: result.updated,
    reconciliations: result.reconciliations,
    filters_applied: {
      transaction_ids: transaction_ids?.length || 0,
      date_from, date_to,
      additional_filters: filters ? Object.keys(filters).length : 0,
    },
  });
}));

/** POST /transactions – create a shared transaction */
router.post('/transactions', asyncRoute(async (req, res) => {
  const body = req.body;
  const errors = [];
  const valid = {};

  for (const f of ['date', 'description', 'amount']) {
    if (!Object.prototype.hasOwnProperty.call(body, f)) errors.push(`Field "${f}" is required`);
  }

  for (const [k, v] of Object.entries(body)) {
    if (!SHARED.allowedFields.includes(k)) continue;
    const t = getFieldType(k);
    const n = normalizeValue(v, t);
    if (k === 'amount' && n === null) errors.push('Amount must be a valid number');
    else if (k === 'date'  && n === null) errors.push('Invalid date format');
    else if (k === 'mark') valid[k] = n ?? false;
    else valid[k] = n;
  }
  if (errors.length) return res.status(400).json({ success: false, errors });

  const keys = Object.keys(valid);
  const placeholders = keys.map((_, i) => `$${i + 1}`);
  const { rows } = await pool.query(
    `INSERT INTO ${SHARED.table} (${keys.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`,
    Object.values(valid),
  );
  const { rows: full } = await pool.query(`SELECT * FROM ${SHARED.view} WHERE id = $1`, [rows[0].id]);
  return created(res, full[0], 'Transaction created successfully');
}));

/* ================================================================== */
/* Generic per-type handlers (shared / personal / offset)              */
/* ================================================================== */

function mountTypeRoutes(cfg, paths) {
  /* ---- GET list (simple, no filters) --------------------------- */
  if (paths.list) {
    router.get(paths.list, asyncRoute(async (_req, res) => {
      const { rows } = await pool.query(`SELECT * FROM ${cfg.view} ORDER BY date DESC`);
      res.json(rows);
    }));
  }

  /* ---- POST create (personal / offset only – category lookup) -- */
  if (paths.create) {
    router.post(paths.create, asyncRoute(async (req, res) => {
      const { date, description, amount, category, label } = req.body;
      if (!date || !description || amount === undefined) {
        return res.status(400).json({ success: false, errors: ['Date, description, and amount are required'] });
      }
      const data = await withTransaction(async (client) => {
        const categoryId = await resolveCategoryNameOrIdToId(client, category, cfg.categoryTable);
        const cols = ['date', 'description', 'amount', 'category'];
        const vals = [date, description, amount, categoryId];
        if (cfg.splitExtraColumns.includes('label')) { cols.push('label'); vals.push(label); }
        const ph = cols.map((_, i) => `$${i + 1}`);
        const ins = await client.query(
          `INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${ph.join(', ')}) RETURNING id`, vals,
        );
        const full = await client.query(`SELECT * FROM ${cfg.view} WHERE id = $1`, [ins.rows[0].id]);
        return full.rows[0];
      });
      return created(res, data, 'Transaction created successfully');
    }));
  }

  /* ---- PUT /:id – smart diff-based update ---------------------- */
  router.put(paths.update, asyncRoute(async (req, res) => {
    const { id } = req.params;
    const updates = req.body;

    const result = await withTransaction(async (client) => {
      const cur = await client.query(`SELECT * FROM ${cfg.view} WHERE id = $1`, [id]);
      if (!cur.rows.length) return { notFound: true };
      const current = cur.rows[0];

      const validUpdates = {};
      for (const [k, v] of Object.entries(updates)) {
        if (!cfg.updateFields.includes(k)) continue;
        const ftype = getFieldType(k);

        if (k === 'category' && cfg.categoryTable) {
          // Compare names (view exposes names), store ids
          if (!valuesAreEqual(current[k], v, ftype)) {
            validUpdates[k] = await resolveCategoryNameOrIdToId(client, v, cfg.categoryTable);
          }
          continue;
        }

        let processed = normalizeValue(v, ftype);
        if (k === 'mark' && processed === null) processed = false;
        if ((k === 'amount' || k === 'date') && processed === null) {
          throw Object.assign(new Error(`A valid ${k} is required`), { status: 400 });
        }
        if (!valuesAreEqual(current[k], processed, ftype)) validUpdates[k] = processed;
      }

      if (!Object.keys(validUpdates).length) return { optimized: true, data: current };

      const { clause, values } = buildSetClause(validUpdates);
      values.push(id);
      await client.query(
        `UPDATE ${cfg.table} SET ${clause} WHERE id = $${values.length}`, values,
      );
      if (validUpdates.mark === false) await releaseTransactions(client, [id]);
      const fresh = await client.query(`SELECT * FROM ${cfg.view} WHERE id = $1`, [id]);
      const allocations = 'amount' in validUpdates
        ? await syncAllocationsToAmount(client, cfg, id, fresh.rows[0].amount)
        : undefined;
      return { data: fresh.rows[0], changedFields: Object.keys(validUpdates), allocations };
    });

    if (result.notFound)  return notFound(res, 'Transaction not found');
    if (result.optimized) return ok(res, result.data, { message: 'No changes detected - transaction not updated', optimized: true });
    return ok(res, result.data, {
      message: 'Transaction updated successfully',
      changedFields: result.changedFields,
      allocations: result.allocations,
    });
  }));

  /* ---- POST /split – split into child transactions ------------- */
  /* Optional: user_id on a split assigns it to that user, and originalUserId does so for   */
  /* the original unless it is assigned already. personal/offset: originalCategory also     */
  /* re-buckets the original; with that alone (no splits) the whole amount stays on it.     */
  router.post(paths.split, asyncRoute(async (req, res) => {
    const { originalTransactionId, remainingAmount, splitTransactions, originalCategory, originalUserId } = req.body;
    if (!originalTransactionId || remainingAmount === undefined || !Array.isArray(splitTransactions)) {
      return badRequest(res, 'Invalid request data. Required: originalTransactionId, remainingAmount, splitTransactions array');
    }

    const out = await withTransaction(async (client) => {
      // Lock it, so that two simultaneous requests cannot both split the same amount
      await client.query(`SELECT 1 FROM ${cfg.table} WHERE id = $1 FOR UPDATE`, [originalTransactionId]);
      const orig = await client.query(`SELECT * FROM ${cfg.view} WHERE id = $1`, [originalTransactionId]);
      if (!orig.rows.length) throw Object.assign(new Error('Original transaction not found'), { status: 404 });
      const original = orig.rows[0];
      const originalAmount = parseFloat(original.amount);
      const sign = originalAmount < 0 ? -1 : 1;

      // Validate splits
      const errors = [];
      let splitTotal = 0;
      splitTransactions.forEach((s, i) => {
        for (const rf of cfg.splitRequiredFields) {
          if (!s[rf]) errors.push(`Split #${i + 1}: ${rf} is required`);
        }
        const amt = Math.abs(parseFloat(s.amount));
        if (Number.isNaN(amt) || amt <= 0) errors.push(`Split #${i + 1}: Amount must be a non-zero number`);
        else splitTotal += amt;
      });
      if (errors.length) throw Object.assign(new Error(errors.join('; ')), { status: 400, errors });

      if (cfg.categoryTable) {
        // personal/offset: strict total match
        const total = Math.abs(remainingAmount) + splitTotal;
        if (Math.abs(total - Math.abs(originalAmount)) > 0.01) {
          throw Object.assign(new Error(
            `The total of splits and remaining amount (${total.toFixed(2)}) does not match the original transaction amount (${Math.abs(originalAmount).toFixed(2)})`,
          ), { status: 400 });
        }
      } else if (splitTotal - Math.abs(originalAmount) > 0.005) { // tolerate float noise, e.g. 1.10 + 2.20
        // shared: allow partial split, just not over
        throw Object.assign(new Error('Split amounts exceed the original transaction amount'), { status: 400 });
      }

      // Insert children
      const createdRows = [];
      for (const s of splitTransactions) {
        const cols = ['date', 'description', 'amount', 'split_from_id'];
        // personal/offset force sign of original; shared preserves caller-provided sign
        const amt = cfg.categoryTable ? sign * Math.abs(parseFloat(s.amount)) : s.amount;
        const vals = [original.date, s.description, amt, originalTransactionId];

        if (cfg.categoryTable) {
          cols.push('category');
          vals.push(await resolveCategoryNameOrIdToId(client, s.category, cfg.categoryTable));
        } else {
          cols.push('bank_category');
          vals.push(s.bank_category || original.bank_category);
        }
        for (const extra of cfg.splitExtraColumns) {
          if (extra === 'bank_category') continue; // already handled above
          cols.push(extra);
          vals.push(s[extra] !== undefined ? s[extra] : original[extra] ?? (extra === 'mark' ? false : null));
        }

        const ph = cols.map((_, i) => `$${i + 1}`);
        const ins = await client.query(
          `INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${ph.join(', ')}) RETURNING *`, vals,
        );
        createdRows.push(ins.rows[0]);
      }

      if (cfg.code === 'shared') {
        // Parts of an already reconciled transaction stay in its reconciliation
        await client.query(
          `INSERT INTO reconciliation_transactions (reconciliation_id, transaction_id, marked_paid)
           SELECT rt.reconciliation_id, child.id, rt.marked_paid
             FROM reconciliation_transactions rt CROSS JOIN UNNEST($2::bigint[]) AS child(id)
            WHERE rt.transaction_id = $1`,
          [originalTransactionId, createdRows.map((r) => r.id)],
        );
      }

      // Update original: shared uses signed remainingAmount as-is; personal/offset force sign and zero-out when fully split
      let newAmount;
      if (cfg.categoryTable) {
        newAmount = Math.abs(remainingAmount) > 0 ? sign * Math.abs(remainingAmount) : 0;
      } else {
        newAmount = remainingAmount;
      }
      const { rows: [updated] } = await client.query(
        `UPDATE ${cfg.table} SET amount = $1, has_split = has_split OR $3 WHERE id = $2 RETURNING amount`,
        [newAmount, originalTransactionId, createdRows.length > 0],
      );
      if (cfg.categoryTable && originalCategory) {
        const categoryId = await resolveCategoryNameOrIdToId(client, originalCategory, cfg.categoryTable);
        await client.query(`UPDATE ${cfg.table} SET category = $1 WHERE id = $2`, [categoryId, originalTransactionId]);
      }

      const assignments = createdRows
        .map((row, i) => ({ transactionId: row.id, amount: row.amount, userId: splitTransactions[i].user_id }))
        .filter((a) => a.userId != null);
      if (originalUserId != null && !await isAssigned(client, cfg, original)) {
        assignments.push({ transactionId: originalTransactionId, amount: updated.amount, userId: originalUserId });
      }
      await assignToUsers(client, cfg, assignments);
      const allocations = await syncAllocationsToAmount(client, cfg, originalTransactionId, updated.amount);

      return { originalAmount, createdRows, signedRemaining: newAmount, allocations };
    });

    return res.json({
      success: true,
      message: 'Transaction split successfully',
      data: {
        originalTransactionId,
        originalAmount: out.originalAmount,
        splitTransactions: out.createdRows,   // same order as the request
        remainingAmount: out.signedRemaining,
        allocations: out.allocations,         // the original's, after the amount change
      },
    });
  }));
}

mountTypeRoutes(SHARED, {
  update: '/transactions/:id',
  split:  '/transactions/split',
});
mountTypeRoutes(TRANSACTION_TYPES.personal, {
  list:   '/personal-transactions',
  create: '/personal-transactions',
  update: '/personal-transactions/:id',
  split:  '/personal-transactions/split',
});
mountTypeRoutes(TRANSACTION_TYPES.offset, {
  list:   '/offset-transactions',
  create: '/offset-transactions',
  update: '/offset-transactions/:id',
  split:  '/offset-transactions/split',
});

module.exports = router;
