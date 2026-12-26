const express = require('express');
const { withClient, withTransaction } = require('../db');
const { asyncRoute, ok, created, parseUserId } = require('../helpers');

/**
 * Yearly bills of a user, to work out how much to put aside each month.
 * A bill has at most one cost per year, always stored as the amount for the whole year,
 * with a note that explains it. A year without its own cost carries over the latest
 * earlier one; the clients work that out (frontend/src/utils/bills.js).
 * That is always the full cost. shared_by is how many people split it evenly, 1 for only the user.
 * Bills can be put in named groups. Both are listed in the order the user arranged them, and
 * have a color such as "#2f86e8", or null for the default of the clients.
 */
const router = express.Router();

const MAX_NAME_LENGTH = 100;
const MAX_AMOUNT = 9999999.99;
const MAX_SHARED_BY = 10;

const fail = (status, message) => Object.assign(new Error(message), { status });

function parseName(value, kind = 'Bill') {
  const name = String(value ?? '').trim();
  if (!name) throw fail(400, `${kind} name is required`);
  if (name.length > MAX_NAME_LENGTH) throw fail(400, `${kind} names can have at most ${MAX_NAME_LENGTH} characters`);
  return name;
}

function parseYear(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 1900 || year > 2200) throw fail(400, 'A valid year is required');
  return year;
}

function parseAmount(value) {
  const amount = Math.round(parseFloat(value) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT) throw fail(400, 'Cost must be a number of zero or more');
  return amount;
}

const parseNote = (value) => String(value ?? '').trim() || null;

function parseColor(value) {
  if (value === undefined || value === null) return null;
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw fail(400, 'A color such as #2f86e8 is required');
  return value.toLowerCase();
}

function parseSharedBy(value) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_SHARED_BY) throw fail(400, `A bill can be shared by 1 to ${MAX_SHARED_BY} people`);
  return value;
}

function parseIds(value) {
  if (!Array.isArray(value) || !value.every(Number.isInteger) || new Set(value).size !== value.length) {
    throw fail(400, 'A list of different ids is required');
  }
  return value;
}

async function listBills(client, { userId = null, id = null }) {
  const { rows } = await client.query(`
    SELECT b.id, b.user_id, b.name, b.color, b.group_id, b.shared_by,
           COALESCE(JSON_AGG(JSON_BUILD_OBJECT('year', c.year, 'annual_amount', c.annual_amount, 'note', c.note)
                             ORDER BY c.year) FILTER (WHERE c.year IS NOT NULL), '[]') AS costs
      FROM bills b
      LEFT JOIN bill_costs c ON c.bill_id = b.id
     WHERE ($1::int IS NULL OR b.user_id = $1) AND ($2::int IS NULL OR b.id = $2)
     GROUP BY b.id
     ORDER BY b.position, b.id`, [userId, id]);
  return rows;
}

const loadBill = async (client, id) => (await listBills(client, { id }))[0];

/** Everything the Bills page shows for a user. */
async function loadOverview(client, userId) {
  const { rows: groups } = await client.query('SELECT id, name, color FROM bill_groups WHERE user_id = $1 ORDER BY position, id', [userId]);
  return { groups, bills: await listBills(client, { userId }) };
}

async function requireUser(client, id) {
  const { rows: [user] } = await client.query(
    "SELECT id FROM users WHERE id::text = $1 AND is_active AND username <> 'default'", [String(id)],
  );
  if (!user) throw fail(400, 'Choose an active user of this app');
  return user;
}

/** Load a bill and lock it for the rest of the DB transaction. */
async function lockBill(client, id) {
  const { rows } = await client.query('SELECT id, user_id, name FROM bills WHERE id = $1 FOR UPDATE', [id]);
  if (!rows.length) throw fail(404, 'Bill not found');
  return rows[0];
}

async function requireFreeName(client, userId, name, ownId = null) {
  const { rows } = await client.query(
    'SELECT name FROM bills WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND id IS DISTINCT FROM $3', [userId, name, ownId],
  );
  if (rows.length) throw fail(409, `You already have a bill called "${rows[0].name}"`);
}

async function requireFreeGroupName(client, userId, name, ownId = null) {
  const { rows } = await client.query(
    'SELECT name FROM bill_groups WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND id IS DISTINCT FROM $3', [userId, name, ownId],
  );
  if (rows.length) throw fail(409, `You already have a group called "${rows[0].name}"`);
}

/** The id of a group of this user, or null for no group. */
async function parseGroupId(client, userId, groupId) {
  if (groupId === undefined || groupId === null) return null;
  const { rows } = await client.query('SELECT id FROM bill_groups WHERE id::text = $1 AND user_id = $2', [String(groupId), userId]);
  if (!rows.length) throw fail(400, 'That group no longer exists');
  return rows[0].id;
}

/** Load a group and lock it for the rest of the DB transaction. */
async function lockGroup(client, id) {
  const { rows } = await client.query('SELECT id, user_id, name FROM bill_groups WHERE id = $1 FOR UPDATE', [id]);
  if (!rows.length) throw fail(404, 'Group not found');
  return rows[0];
}

/** Make these the only bills of the group. They leave the group they were in. */
async function setGroupBills(client, group, billIds) {
  const { rows } = await client.query('SELECT id FROM bills WHERE user_id = $1 AND id = ANY($2::int[]) FOR UPDATE', [group.user_id, billIds]);
  if (rows.length !== billIds.length) throw fail(400, 'Some of these bills no longer exist');
  await client.query(
    `UPDATE bills SET group_id = CASE WHEN id = ANY($2::int[]) THEN $1::int END
      WHERE group_id = $1 OR id = ANY($2::int[])`, [group.id, billIds],
  );
}

const saveCost = (client, billId, { year, amount, note }) => client.query(
  `INSERT INTO bill_costs (bill_id, year, annual_amount, note) VALUES ($1, $2, $3, $4)
   ON CONFLICT (bill_id, year) DO UPDATE SET annual_amount = EXCLUDED.annual_amount, note = EXCLUDED.note`,
  [billId, year, amount, note],
);

/** GET /bills/:userId – { groups, bills } in order, each bill with its costs per year, oldest year first */
router.get('/bills/:userId', asyncRoute(async (req, res) => {
  ok(res, await withClient((client) => loadOverview(client, parseUserId(req.params.userId))));
}));

/** POST /bills { user_id, name, year, annual_amount, note, color?, group_id?, shared_by? } – added after the other bills */
router.post('/bills', asyncRoute(async (req, res) => {
  const name = parseName(req.body.name);
  const color = parseColor(req.body.color);
  const sharedBy = parseSharedBy(req.body.shared_by ?? 1);
  const cost = { year: parseYear(req.body.year), amount: parseAmount(req.body.annual_amount), note: parseNote(req.body.note) };

  const bill = await withTransaction(async (client) => {
    const user = await requireUser(client, req.body.user_id);
    await requireFreeName(client, user.id, name);
    const groupId = await parseGroupId(client, user.id, req.body.group_id);
    const { rows: [{ id }] } = await client.query(
      `INSERT INTO bills (user_id, name, color, group_id, shared_by, position)
       SELECT $1, $2, $3, $4, $5, COALESCE(MAX(position), 0) + 1 FROM bills WHERE user_id = $1
       RETURNING id`, [user.id, name, color, groupId, sharedBy],
    );
    await saveCost(client, id, cost);
    return loadBill(client, id);
  });
  created(res, bill, `Bill "${bill.name}" added`);
}));

/**
 * PUT /bills/:id { name?, color?, group_id?, shared_by?, cost?: { year, annual_amount?, note? } }
 * Leaving out the amount or note keeps it: the amount of that year or the one carried over.
 */
router.put('/bills/:id', asyncRoute(async (req, res) => {
  const { name: newName, color, group_id: newGroupId, shared_by: sharedBy, cost } = req.body;

  const bill = await withTransaction(async (client) => {
    const current = await lockBill(client, req.params.id);
    if (newName !== undefined) {
      const name = parseName(newName);
      await requireFreeName(client, current.user_id, name, current.id);
      await client.query('UPDATE bills SET name = $1 WHERE id = $2', [name, current.id]);
    }
    if (color !== undefined) await client.query('UPDATE bills SET color = $1 WHERE id = $2', [parseColor(color), current.id]);
    if (sharedBy !== undefined) await client.query('UPDATE bills SET shared_by = $1 WHERE id = $2', [parseSharedBy(sharedBy), current.id]);
    if (newGroupId !== undefined) {
      const groupId = await parseGroupId(client, current.user_id, newGroupId);
      await client.query('UPDATE bills SET group_id = $1 WHERE id = $2', [groupId, current.id]);
    }
    if (cost) {
      const year = parseYear(cost.year);
      const { rows: [latest] } = await client.query(
        'SELECT year, annual_amount, note FROM bill_costs WHERE bill_id = $1 AND year <= $2 ORDER BY year DESC LIMIT 1', [current.id, year],
      );
      if (cost.annual_amount === undefined && !latest) throw fail(400, `Enter a cost for ${year} first`);
      await saveCost(client, current.id, {
        year,
        amount: cost.annual_amount === undefined ? latest.annual_amount : parseAmount(cost.annual_amount),
        note: cost.note === undefined ? (latest?.year === year ? latest.note : null) : parseNote(cost.note),
      });
    }
    return loadBill(client, current.id);
  });
  ok(res, bill, { message: `Bill "${bill.name}" saved` });
}));

/**
 * PUT /bills/:userId/arrangement { group_ids, bills: [{ id, group_id }] }
 * Saves the order of all groups and bills of a user, and which group each bill is in.
 */
router.put('/bills/:userId/arrangement', asyncRoute(async (req, res) => {
  const userId = parseUserId(req.params.userId);
  const groupIds = parseIds(req.body.group_ids);
  const billIds = parseIds(Array.isArray(req.body.bills) ? req.body.bills.map(bill => bill?.id) : null);
  const billGroupIds = req.body.bills.map(bill => bill.group_id ?? null);
  if (billGroupIds.some(id => id !== null && !groupIds.includes(id))) throw fail(400, 'A bill is in a group that is not listed');

  await withTransaction(async (client) => {
    for (const [table, ids] of [['bill_groups', groupIds], ['bills', billIds]]) {
      const { rows } = await client.query(`SELECT id FROM ${table} WHERE user_id = $1 FOR UPDATE`, [userId]);
      if (rows.length !== ids.length || !rows.every(row => ids.includes(row.id))) {
        throw fail(409, 'Your bills were changed somewhere else. Try again');
      }
    }
    await client.query(
      `UPDATE bill_groups g SET position = o.position
         FROM UNNEST($1::int[]) WITH ORDINALITY AS o(id, position) WHERE g.id = o.id`, [groupIds],
    );
    await client.query(
      `UPDATE bills b SET position = o.position, group_id = o.group_id
         FROM UNNEST($1::int[], $2::int[]) WITH ORDINALITY AS o(id, group_id, position) WHERE b.id = o.id`, [billIds, billGroupIds],
    );
  });
  ok(res, null, { message: 'Order saved' });
}));

/** DELETE /bills/:id/costs/:year – forget one year, so it carries over the earlier cost again */
router.delete('/bills/:id/costs/:year', asyncRoute(async (req, res) => {
  const year = parseYear(req.params.year);
  const bill = await withTransaction(async (client) => {
    const { id } = await lockBill(client, req.params.id);
    const { rowCount } = await client.query('DELETE FROM bill_costs WHERE bill_id = $1 AND year = $2', [id, year]);
    if (!rowCount) throw fail(404, `This bill has no cost of its own for ${year}`);
    const remaining = await loadBill(client, id);
    if (!remaining.costs.length) throw fail(400, 'This is the only cost of the bill. Remove the bill instead');
    return remaining;
  });
  ok(res, bill, { message: `Removed ${year} from "${bill.name}"` });
}));

/**
 * DELETE /bills/:id { from_year? }
 * With from_year the bill stops: it costs nothing from that year on, and earlier years stay.
 * Without it, the bill is deleted with its whole history.
 */
router.delete('/bills/:id', asyncRoute(async (req, res) => {
  const fromYear = req.body?.from_year === undefined ? null : parseYear(req.body.from_year);
  const result = await withTransaction(async (client) => {
    const { id, name } = await lockBill(client, req.params.id);
    if (fromYear === null) {
      await client.query('DELETE FROM bills WHERE id = $1', [id]);
      return { bill: null, message: `Bill "${name}" deleted` };
    }
    await client.query('DELETE FROM bill_costs WHERE bill_id = $1 AND year > $2', [id, fromYear]);
    const { rows: [current] } = await client.query('SELECT note FROM bill_costs WHERE bill_id = $1 AND year = $2', [id, fromYear]);
    await saveCost(client, id, { year: fromYear, amount: 0, note: current?.note ?? null });
    return { bill: await loadBill(client, id), message: `Bill "${name}" stopped from ${fromYear}` };
  });
  ok(res, result.bill, { message: result.message });
}));

/** POST /bill-groups { user_id, name, color?, bill_ids? } – these routes return the same as GET /bills/:userId */
router.post('/bill-groups', asyncRoute(async (req, res) => {
  const name = parseName(req.body.name, 'Group');
  const color = parseColor(req.body.color);
  const billIds = parseIds(req.body.bill_ids ?? []);
  const overview = await withTransaction(async (client) => {
    const user = await requireUser(client, req.body.user_id);
    await requireFreeGroupName(client, user.id, name);
    const { rows: [group] } = await client.query(
      `INSERT INTO bill_groups (user_id, name, color, position)
       SELECT $1, $2, $3, COALESCE(MAX(position), 0) + 1 FROM bill_groups WHERE user_id = $1
       RETURNING id, user_id`, [user.id, name, color],
    );
    await setGroupBills(client, group, billIds);
    return loadOverview(client, user.id);
  });
  created(res, overview, `Group "${name}" added`);
}));

/** PUT /bill-groups/:id { name?, color?, bill_ids? } – bill_ids replaces the bills in the group */
router.put('/bill-groups/:id', asyncRoute(async (req, res) => {
  const overview = await withTransaction(async (client) => {
    const group = await lockGroup(client, req.params.id);
    if (req.body.name !== undefined) {
      const name = parseName(req.body.name, 'Group');
      await requireFreeGroupName(client, group.user_id, name, group.id);
      await client.query('UPDATE bill_groups SET name = $1 WHERE id = $2', [name, group.id]);
    }
    if (req.body.color !== undefined) {
      await client.query('UPDATE bill_groups SET color = $1 WHERE id = $2', [parseColor(req.body.color), group.id]);
    }
    if (req.body.bill_ids !== undefined) await setGroupBills(client, group, parseIds(req.body.bill_ids));
    return loadOverview(client, group.user_id);
  });
  ok(res, overview, { message: 'Group saved' });
}));

/** DELETE /bill-groups/:id – its bills stay, without a group */
router.delete('/bill-groups/:id', asyncRoute(async (req, res) => {
  const { overview, name } = await withTransaction(async (client) => {
    const group = await lockGroup(client, req.params.id);
    await client.query('DELETE FROM bill_groups WHERE id = $1', [group.id]);
    return { overview: await loadOverview(client, group.user_id), name: group.name };
  });
  ok(res, overview, { message: `Group "${name}" removed. Its bills were kept` });
}));

module.exports = router;
