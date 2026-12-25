const express = require('express');
const { withClient, withTransaction } = require('../db');
const { saveShares } = require('../reconciliations');
const { asyncRoute, ok, created } = require('../helpers');

/**
 * A reconciliation is one round of paying off shared transactions: the date range, the exact
 * transactions it covered and what each user owed. It lets the Personal page split the bank
 * transfer into the right buckets later, once the bank feed has caught up.
 */
const router = express.Router();

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });

async function listReconciliations(client, id = null) {
  const { rows } = await client.query(`
    SELECT r.id, r.note, r.created_at,
           TO_CHAR(r.start_date, 'YYYY-MM-DD') AS start_date,
           TO_CHAR(r.end_date, 'YYYY-MM-DD') AS end_date,
           (SELECT COUNT(*)::int FROM reconciliation_transactions t WHERE t.reconciliation_id = r.id) AS transaction_count,
           (SELECT COALESCE(JSON_AGG(t.transaction_id), '[]')
              FROM reconciliation_transactions t WHERE t.reconciliation_id = r.id) AS transaction_ids,
           (SELECT COALESCE(JSON_AGG(JSON_BUILD_OBJECT(
                     'user_id', s.user_id, 'display_name', u.display_name, 'amount', s.amount,
                     'settled_at', s.settled_at, 'personal_transaction_id', s.personal_transaction_id)
                   ORDER BY u.display_name), '[]')
              FROM reconciliation_shares s JOIN users u ON u.id = s.user_id
             WHERE s.reconciliation_id = r.id) AS shares
      FROM reconciliations r
     WHERE $1::int IS NULL OR r.id = $1
     ORDER BY r.end_date DESC, r.id DESC
     LIMIT 200`, [id]);
  return rows;
}

/** GET /reconciliations – newest first */
router.get('/reconciliations', asyncRoute(async (_req, res) => {
  ok(res, await withClient((client) => listReconciliations(client)));
}));

/** POST /reconciliations { transaction_ids, start_date, end_date, note } – marks the transactions as paid */
router.post('/reconciliations', asyncRoute(async (req, res) => {
  const { transaction_ids: ids, start_date: startDate, end_date: endDate, note } = req.body;
  if (!Array.isArray(ids) || !ids.length) throw fail(400, 'Choose at least one transaction to reconcile');
  if (!ISO_DATE.test(startDate) || !ISO_DATE.test(endDate)) throw fail(400, 'A start and end date (YYYY-MM-DD) are required');
  if (startDate > endDate) throw fail(400, 'The start date must not be after the end date');

  const data = await withTransaction(async (client) => {
    const { rows: transactions } = await client.query(
      'SELECT id, mark FROM shared_transactions WHERE id = ANY($1::bigint[]) FOR UPDATE', [ids],
    );
    if (transactions.length !== new Set(ids.map(Number)).size) {
      throw fail(400, 'Some transactions no longer exist. Refresh the page and try again');
    }
    const { rows: [duplicate] } = await client.query(
      `SELECT TO_CHAR(r.start_date, 'FMDD Mon') || ' - ' || TO_CHAR(r.end_date, 'FMDD Mon YYYY') AS range
         FROM reconciliations r JOIN reconciliation_transactions rt ON rt.reconciliation_id = r.id
        GROUP BY r.id
       HAVING COUNT(*) = $2 AND COUNT(*) FILTER (WHERE rt.transaction_id = ANY($1::bigint[])) = $2
        LIMIT 1`, [ids, transactions.length],
    );
    if (duplicate) throw fail(409, `These transactions are already reconciled as ${duplicate.range}`);

    const { rows: [{ id }] } = await client.query(
      'INSERT INTO reconciliations (start_date, end_date, note) VALUES ($1, $2, $3) RETURNING id',
      [startDate, endDate, String(note ?? '').trim() || null],
    );
    await client.query(
      `INSERT INTO reconciliation_transactions (reconciliation_id, transaction_id, marked_paid)
       SELECT $1, t.id, NOT t.mark FROM shared_transactions t WHERE t.id = ANY($2::bigint[])`, [id, ids],
    );
    await saveShares(client, [id]);
    await client.query('UPDATE shared_transactions SET mark = true WHERE id = ANY($1::bigint[]) AND NOT mark', [ids]);
    return (await listReconciliations(client, id))[0];
  });
  created(res, data, `Reconciled ${data.transaction_count} transaction${data.transaction_count === 1 ? '' : 's'}`);
}));

/** PUT /reconciliations/:id/shares/:userId { settled, personal_transaction_id } */
router.put('/reconciliations/:id/shares/:userId', asyncRoute(async (req, res) => {
  const { settled, personal_transaction_id: transactionId = null } = req.body;
  if (typeof settled !== 'boolean') throw fail(400, 'settled must be true or false');

  const data = await withTransaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE reconciliation_shares
          SET settled_at = CASE WHEN $1 THEN CURRENT_TIMESTAMP END, personal_transaction_id = $2
        WHERE reconciliation_id = $3 AND user_id = $4`,
      [settled, settled ? transactionId : null, req.params.id, req.params.userId],
    );
    if (!rowCount) throw fail(404, 'Reconciliation not found for this user');
    return (await listReconciliations(client, req.params.id))[0];
  });
  ok(res, data);
}));

/** DELETE /reconciliations/:id – undo: also un-marks the transactions it marked as paid */
router.delete('/reconciliations/:id', asyncRoute(async (req, res) => {
  const unmarkedIds = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE shared_transactions SET mark = false
        WHERE id IN (SELECT transaction_id FROM reconciliation_transactions WHERE reconciliation_id = $1 AND marked_paid)
          AND id NOT IN (SELECT transaction_id FROM reconciliation_transactions WHERE reconciliation_id <> $1)
        RETURNING id`, [req.params.id],
    );
    const { rowCount } = await client.query('DELETE FROM reconciliations WHERE id = $1', [req.params.id]);
    if (!rowCount) throw fail(404, 'Reconciliation not found');
    return rows.map((r) => r.id);
  });
  ok(res, { unmarked_ids: unmarkedIds }, {
    message: `Reconciliation undone. ${unmarkedIds.length} transaction${unmarkedIds.length === 1 ? ' is' : 's are'} unpaid again`,
  });
}));

module.exports = router;
