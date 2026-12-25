const express = require('express');
const { withClient, withTransaction } = require('../db');
const { TRANSACTION_TYPES } = require('../transactionTypes');
const { asyncRoute, ok, created, toLocalDateString } = require('../helpers');

/**
 * Savings buckets of the Personal and Offset pages (rows of personal_category / offset_category).
 *
 * Deleting never loses history: an empty bucket is removed, any other bucket is archived.
 *  - strategy 'archive' keeps its transactions where they are. A remaining balance is moved
 *    to another bucket with a pair of transfer transactions, so bucket totals still add up.
 *  - strategy 'merge' recategorises its transactions into another bucket. Their ids are kept
 *    in bucket_events, so restoring the bucket brings them back.
 */
const router = express.Router();

const RESERVED_NAMES = ['uncategorized', 'original']; // have a special meaning in the clients
const MAX_NAME_LENGTH = 100;

const fail = (status, message) => Object.assign(new Error(message), { status });

function getAccount(req) {
  const cfg = TRANSACTION_TYPES[req.params.account];
  if (!cfg?.categoryTable) throw fail(404, 'Unknown account. Use personal or offset');
  return cfg;
}

/** Load what uses the account's buckets. Returns a function: bucket -> list of descriptions. */
async function loadBucketUsage(client, cfg) {
  if (cfg.code === 'offset') {
    const { rows: plans } = await client.query('SELECT name, config FROM offset_split_plans ORDER BY id');
    return ({ id }) => plans
      .filter(({ config }) => config.leftover_bucket_id === id
        || config.costs.some((c) => c.bucket_id === id)
        || config.contributors.some((c) => c.allocations.some((a) => a.bucket_id === id)))
      .map((plan) => `split plan "${plan.name}"`);
  }

  const { rows: rules } = await client.query('SELECT rule_name, source_bucket, dest_bucket FROM auto_distribution_rules ORDER BY id');
  const { rows: groups } = await client.query('SELECT group_name, personal_category FROM personal_split_groups WHERE is_active ORDER BY id');
  const { rows: settings } = await client.query(
    'SELECT selected_negative_offset_bucket AS bucket FROM personal_settings WHERE enable_negative_offset_bucket',
  );
  // Rules hold a bucket's id or, in older rows, its name
  const refersTo = (value, bucket) => value === bucket.category || value === String(bucket.id);
  return (bucket) => [
    ...rules.filter((r) => refersTo(r.source_bucket, bucket) || refersTo(r.dest_bucket, bucket))
      .map((r) => `auto rule "${r.rule_name}"`),
    ...groups.filter((g) => g.personal_category === bucket.category).map((g) => `split group "${g.group_name}"`),
    ...settings.filter((s) => s.bucket === bucket.category).map(() => 'the negative bucket setting'),
  ];
}

async function listBuckets(client, cfg) {
  const { rows } = await client.query(`
    SELECT c.id, c.category, c.archived_at,
           COUNT(t.id)::int AS transaction_count,
           COALESCE(SUM(t.amount), 0) AS balance,
           e.action AS last_action, e.target_name AS last_target
      FROM ${cfg.categoryTable} c
      LEFT JOIN ${cfg.table} t ON t.category = c.id
      LEFT JOIN LATERAL (
        SELECT action, target_name FROM bucket_events
         WHERE account = $1 AND bucket_id = c.id ORDER BY id DESC LIMIT 1) e ON true
     GROUP BY c.id, e.action, e.target_name
     ORDER BY c.category`, [cfg.code]);
  const usedBy = await loadBucketUsage(client, cfg);
  return rows.map((r) => ({ ...r, balance: parseFloat(r.balance), used_by: usedBy(r) }));
}

/** Load a bucket and lock it for the rest of the DB transaction. */
async function lockBucket(client, cfg, id, notFoundMessage = 'Bucket not found') {
  const { rows } = await client.query(
    `SELECT id, category, archived_at FROM ${cfg.categoryTable} WHERE id = $1 FOR UPDATE`, [id],
  );
  if (!rows.length) throw fail(404, notFoundMessage);
  return rows[0];
}

async function lockTarget(client, cfg, targetId, bucket) {
  if (!targetId) throw fail(400, 'Choose the bucket to move to');
  if (Number(targetId) === bucket.id) throw fail(400, 'Choose a different bucket to move to');
  const target = await lockBucket(client, cfg, targetId, 'The bucket to move to was not found');
  if (target.archived_at) throw fail(400, `"${target.category}" is archived. Choose an active bucket to move to`);
  return target;
}

const logEvent = (client, cfg, action, bucket, { target, amount = null, transactionIds = [] } = {}) => client.query(
  `INSERT INTO bucket_events (account, action, bucket_id, bucket_name, target_id, target_name, amount, transaction_ids)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
  [cfg.code, action, bucket.id, bucket.category, target?.id ?? null, target?.category ?? null, amount, transactionIds],
);

const setArchived = (client, cfg, id, archived) => client.query(
  `UPDATE ${cfg.categoryTable} SET archived_at = ${archived ? 'CURRENT_TIMESTAMP' : 'NULL'} WHERE id = $1`, [id],
);

/** GET /buckets/:account – all buckets, archived ones included */
router.get('/buckets/:account', asyncRoute(async (req, res) => {
  const cfg = getAccount(req);
  ok(res, await withClient((client) => listBuckets(client, cfg)));
}));

/** POST /buckets/:account { name } */
router.post('/buckets/:account', asyncRoute(async (req, res) => {
  const cfg = getAccount(req);
  const name = String(req.body.name ?? '').trim();
  if (!name) throw fail(400, 'Bucket name is required');
  if (name.length > MAX_NAME_LENGTH) throw fail(400, `Bucket names can have at most ${MAX_NAME_LENGTH} characters`);
  // A bare number would be read as a bucket id everywhere categories are accepted
  if (/^\d+$/.test(name)) throw fail(400, 'Bucket names cannot be just a number');
  if (RESERVED_NAMES.includes(name.toLowerCase())) throw fail(400, `"${name}" is a reserved name`);

  const bucket = await withTransaction(async (client) => {
    const { rows: [existing] } = await client.query(
      `SELECT category, archived_at FROM ${cfg.categoryTable} WHERE LOWER(category) = LOWER($1)`, [name],
    );
    if (existing) {
      throw fail(409, existing.archived_at
        ? `"${existing.category}" is in your archived buckets. Restore it instead`
        : `A bucket called "${existing.category}" already exists`);
    }
    const { rows } = await client.query(
      `INSERT INTO ${cfg.categoryTable} (category) VALUES ($1) RETURNING id, category, archived_at`, [name],
    );
    return rows[0];
  });
  created(res, bucket, `Bucket "${bucket.category}" created`);
}));

/** DELETE /buckets/:account/:id { strategy: 'archive' | 'merge', target_id } */
router.delete('/buckets/:account/:id', asyncRoute(async (req, res) => {
  const cfg = getAccount(req);
  const { strategy = 'archive', target_id: targetId } = req.body || {};
  if (!['archive', 'merge'].includes(strategy)) throw fail(400, "strategy must be 'archive' or 'merge'");

  const message = await withTransaction(async (client) => {
    const bucket = await lockBucket(client, cfg, req.params.id);
    const name = bucket.category;
    if (bucket.archived_at) throw fail(400, `"${name}" is already archived`);

    const uses = (await loadBucketUsage(client, cfg))(bucket);
    if (uses.length) throw fail(409, `"${name}" is used by ${uses.join(', ')}. Change that first`);

    const { rows: [{ count, balance }] } = await client.query(
      `SELECT COUNT(*)::int AS count, COALESCE(ROUND(SUM(amount), 2), 0)::float AS balance
         FROM ${cfg.table} WHERE category = $1`, [bucket.id],
    );

    if (!count) {
      // Split groups that were switched off still reference the bucket by foreign key
      const { rows: inactiveUses } = cfg.code === 'personal'
        ? await client.query('SELECT 1 FROM personal_split_groups WHERE personal_category = $1 LIMIT 1', [name])
        : { rows: [] };
      if (!inactiveUses.length) {
        await client.query(`DELETE FROM ${cfg.categoryTable} WHERE id = $1`, [bucket.id]);
        return `Bucket "${name}" deleted`;
      }
    }

    if (strategy === 'merge' && count) {
      const target = await lockTarget(client, cfg, targetId, bucket);
      const { rows: moved } = await client.query(
        `UPDATE ${cfg.table} SET category = $1 WHERE category = $2 RETURNING id`, [target.id, bucket.id],
      );
      await setArchived(client, cfg, bucket.id, true);
      await logEvent(client, cfg, 'merged', bucket, { target, amount: balance, transactionIds: moved.map((r) => r.id) });
      return `Moved ${moved.length} transaction${moved.length === 1 ? '' : 's'} to "${target.category}" and archived "${name}"`;
    }

    if (balance === 0) {
      await setArchived(client, cfg, bucket.id, true);
      await logEvent(client, cfg, 'archived', bucket);
      return `Bucket "${name}" archived`;
    }

    const target = await lockTarget(client, cfg, targetId, bucket);
    const today = toLocalDateString(new Date());
    const { rows: transfers } = await client.query(
      `INSERT INTO ${cfg.table} (date, description, amount, category)
       VALUES ($1, $2, $3, $4), ($1, $5, $6, $7) RETURNING id`,
      [today, `Balance moved to ${target.category} (bucket archived)`, -balance, bucket.id,
        `Balance moved from ${name} (bucket archived)`, balance, target.id],
    );
    await setArchived(client, cfg, bucket.id, true);
    await logEvent(client, cfg, 'archived', bucket, { target, amount: balance, transactionIds: transfers.map((r) => r.id) });
    return `Bucket "${name}" archived and its balance moved to "${target.category}"`;
  });
  ok(res, null, { message });
}));

/** POST /buckets/:account/:id/restore – also brings back transactions that a merge moved away */
router.post('/buckets/:account/:id/restore', asyncRoute(async (req, res) => {
  const cfg = getAccount(req);
  const message = await withTransaction(async (client) => {
    const bucket = await lockBucket(client, cfg, req.params.id);
    if (!bucket.archived_at) throw fail(400, `"${bucket.category}" is not archived`);

    const { rows: [last] } = await client.query(
      'SELECT * FROM bucket_events WHERE account = $1 AND bucket_id = $2 ORDER BY id DESC LIMIT 1', [cfg.code, bucket.id],
    );
    let returned = [];
    if (last?.action === 'merged') {
      // Leave alone what has been given yet another bucket since
      ({ rows: returned } = await client.query(
        `UPDATE ${cfg.table} SET category = $1 WHERE id = ANY($2::bigint[]) AND category = $3 RETURNING id`,
        [bucket.id, last.transaction_ids, last.target_id],
      ));
    }
    await setArchived(client, cfg, bucket.id, false);
    await logEvent(client, cfg, 'restored', bucket, { transactionIds: returned.map((r) => r.id) });
    return `Bucket "${bucket.category}" restored`
      + (returned.length ? ` with ${returned.length} transaction${returned.length === 1 ? '' : 's'}` : '');
  });
  ok(res, null, { message });
}));

module.exports = router;
