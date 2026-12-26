const { getTypeCache } = require('./transactionTypes');

/**
 * Work out what every user owes for these reconciliations from their transactions.
 * Shares that were already settled stay as they were paid.
 */
async function saveShares(client, reconciliationIds) {
  const sharedTypeId = (await getTypeCache(client)).transactionTypesByCode.get('shared').id;
  await client.query(
    'DELETE FROM reconciliation_shares WHERE reconciliation_id = ANY($1::int[]) AND settled_at IS NULL', [reconciliationIds],
  );
  await client.query(
    `INSERT INTO reconciliation_shares (reconciliation_id, user_id, amount)
     SELECT rt.reconciliation_id, a.user_id, SUM(a.amount)
       FROM reconciliation_transactions rt
       JOIN transaction_split_configs c ON c.transaction_id = rt.transaction_id AND c.transaction_type_id = $2
       JOIN transaction_split_allocations a ON a.split_id = c.id
      WHERE rt.reconciliation_id = ANY($1::int[])
      GROUP BY rt.reconciliation_id, a.user_id
     ON CONFLICT (reconciliation_id, user_id) DO NOTHING`, [reconciliationIds, sharedTypeId],
  );
}

/**
 * Take transactions that are unpaid again out of their reconciliations. A reconciliation with
 * nothing left is deleted. Must run in the same DB transaction that marks them as unpaid.
 * @returns {{ deleted: number, updated: number }} how many reconciliations were affected
 */
async function releaseTransactions(client, transactionIds) {
  const { rows } = await client.query(
    'DELETE FROM reconciliation_transactions WHERE transaction_id = ANY($1::bigint[]) RETURNING reconciliation_id', [transactionIds],
  );
  const affectedIds = [...new Set(rows.map((r) => r.reconciliation_id))];
  if (!affectedIds.length) return { deleted: 0, updated: 0 };

  const { rows: deleted } = await client.query(
    `DELETE FROM reconciliations r
      WHERE id = ANY($1::int[])
        AND NOT EXISTS (SELECT 1 FROM reconciliation_transactions rt WHERE rt.reconciliation_id = r.id)
      RETURNING id`, [affectedIds],
  );
  const deletedIds = new Set(deleted.map((r) => r.id));
  const remainingIds = affectedIds.filter((id) => !deletedIds.has(id));
  if (remainingIds.length) await saveShares(client, remainingIds);
  return { deleted: deletedIds.size, updated: remainingIds.length };
}

module.exports = { saveShares, releaseTransactions };
