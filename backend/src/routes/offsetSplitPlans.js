const express = require('express');
const { pool, withClient, withTransaction } = require('../db');
const { asyncRoute, ok, created, notFound, buildCategoryNameMap } = require('../helpers');

/**
 * Split plans describe how recurring deposits into the offset account are divided:
 *   contributors   who pays in: { user_id, match_text, deposit, allocations: [{ bucket, amount }] }
 *   costs          bills everyone covers together: { name, bucket, amount, match_text }
 *   leftover       what remains goes to leftover_bucket, either pooled and shared equally
 *                  ('equal') or kept by each contributor after an equal share of the costs ('own')
 * The clients do the arithmetic (frontend/src/utils/splitPlan.js) and apply it through
 * POST /offset-transactions/split. Buckets are stored by id and exposed by name; contributors
 * are active users of the app and get their current display name as `name`.
 */
const router = express.Router();

const LEFTOVER_MODES = ['equal', 'own'];
const fail = (message) => Object.assign(new Error(message), { status: 400 });

const text = (value) => String(value ?? '').trim();

function parseAmount(value, label, { allowZero = false } = {}) {
  const amount = Math.round(parseFloat(value) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 0 || (!allowZero && amount === 0)) {
    throw fail(`${label} must be ${allowZero ? 'zero or more' : 'more than zero'}`);
  }
  return amount;
}

/** Validate a plan from a client and convert it to a database row. */
async function parsePlan(client, body) {
  const { rows } = await client.query('SELECT id, category FROM offset_category WHERE archived_at IS NULL');
  const bucketIds = new Map(rows.map((r) => [r.category, r.id]));
  const bucketId = (name, label) => {
    if (!bucketIds.has(name)) throw fail(name ? `Bucket "${name}" does not exist or is archived` : `Choose a bucket for ${label}`);
    return bucketIds.get(name);
  };

  const { rows: users } = await client.query("SELECT id, display_name FROM users WHERE is_active AND username <> 'default'");
  const activeUsers = new Map(users.map((u) => [u.id, u.display_name]));

  const name = text(body.name);
  if (!name) throw fail('Plan name is required');
  if (name.length > 100) throw fail('Plan names can have at most 100 characters');
  if (!Array.isArray(body.contributors) || !body.contributors.length) throw fail('Add at least one contributor');

  const contributors = body.contributors.map((c, i) => {
    const contributor = activeUsers.get(c.user_id);
    if (!contributor) throw fail(`Contributor ${i + 1} is not an active user of this app`);
    const matchText = text(c.match_text);
    if (!matchText) throw fail(`Enter the bank description text that identifies ${contributor}'s deposit`);
    return {
      user_id: c.user_id,
      match_text: matchText,
      deposit: parseAmount(c.deposit, `${contributor}'s deposit`),
      allocations: (c.allocations || []).map((a) => ({
        bucket_id: bucketId(a.bucket, `${contributor}'s savings`),
        amount: parseAmount(a.amount, `${contributor}'s savings amount`),
      })),
    };
  });
  if (new Set(contributors.map((c) => c.user_id)).size !== contributors.length) throw fail('Each contributor can only be in the plan once');
  const costs = (body.costs || []).map((c, i) => {
    const cost = text(c.name) || `Shared cost ${i + 1}`;
    return { name: cost, bucket_id: bucketId(c.bucket, cost), amount: parseAmount(c.amount, cost), match_text: text(c.match_text) };
  });
  const leftoverMode = body.leftover_mode || LEFTOVER_MODES[0];
  if (!LEFTOVER_MODES.includes(leftoverMode)) throw fail(`leftover_mode must be one of: ${LEFTOVER_MODES.join(', ')}`);

  return {
    name,
    autoApply: body.auto_apply === true,
    config: { contributors, costs, leftover_bucket_id: bucketId(body.leftover_bucket, 'the leftover'), leftover_mode: leftoverMode },
  };
}

/** Names of all buckets and users, including archived and inactive ones that a plan may still refer to. */
async function loadNames(client) {
  const { rows } = await client.query('SELECT id, display_name FROM users');
  return {
    bucketNames: await buildCategoryNameMap(client, 'offset_category'),
    userNames: new Map(rows.map((u) => [u.id, u.display_name])),
  };
}

/** Convert a database row for clients: bucket names instead of ids, and contributors with their name. */
function formatPlan({ id, name, auto_apply, config }, { bucketNames, userNames }) {
  const named = ({ bucket_id: bucketId, ...rest }) => ({ ...rest, bucket: bucketNames.get(bucketId) ?? null });
  return {
    id,
    name,
    auto_apply,
    contributors: config.contributors.map((c) => ({ ...c, name: userNames.get(c.user_id) ?? 'Unknown user', allocations: c.allocations.map(named) })),
    costs: config.costs.map(named),
    leftover_bucket: bucketNames.get(config.leftover_bucket_id) ?? null,
    leftover_mode: config.leftover_mode,
  };
}

const formatRow = async (client, row) => formatPlan(row, await loadNames(client));

router.get('/offset-split-plans', asyncRoute(async (_req, res) => {
  const plans = await withClient(async (client) => {
    const { rows } = await client.query('SELECT * FROM offset_split_plans ORDER BY id');
    const names = await loadNames(client);
    return rows.map((row) => formatPlan(row, names));
  });
  ok(res, plans);
}));

router.post('/offset-split-plans', asyncRoute(async (req, res) => {
  const plan = await withTransaction(async (client) => {
    const { name, autoApply, config } = await parsePlan(client, req.body);
    const { rows } = await client.query(
      'INSERT INTO offset_split_plans (name, auto_apply, config) VALUES ($1, $2, $3) RETURNING *', [name, autoApply, config],
    );
    return formatRow(client, rows[0]);
  });
  created(res, plan, `Split plan "${plan.name}" created`);
}));

router.put('/offset-split-plans/:id', asyncRoute(async (req, res) => {
  const plan = await withTransaction(async (client) => {
    const { name, autoApply, config } = await parsePlan(client, req.body);
    const { rows } = await client.query(
      `UPDATE offset_split_plans SET name = $1, auto_apply = $2, config = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = $4 RETURNING *`, [name, autoApply, config, req.params.id],
    );
    return rows.length ? formatRow(client, rows[0]) : null;
  });
  if (!plan) return notFound(res, 'Split plan not found');
  ok(res, plan, { message: `Split plan "${plan.name}" saved` });
}));

router.delete('/offset-split-plans/:id', asyncRoute(async (req, res) => {
  const { rows } = await pool.query('DELETE FROM offset_split_plans WHERE id = $1 RETURNING name', [req.params.id]);
  if (!rows.length) return notFound(res, 'Split plan not found');
  ok(res, null, { message: `Split plan "${rows[0].name}" deleted` });
}));

module.exports = router;
