import React from 'react';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Bills from './Bills';
import { BILL_COLORS } from './utils/billColors';

// The chart itself needs a canvas; keep what it is asked to draw
const chart = vi.hoisted(() => ({ props: null }));
vi.mock('react-chartjs-2', () => ({
  Line: (props) => {
    chart.props = props;
    return null;
  },
}));

const YEAR = new Date().getFullYear();
const USERS = [
  { id: 1, username: 'Alex', display_name: 'Alex', is_active: true },
  { id: 2, username: 'Sam', display_name: 'Sam', is_active: true },
  { id: 3, username: 'Old', display_name: 'Old', is_active: false },
];
const cost = (year, annual_amount, note = null) => ({ year, annual_amount, note });

let bills; // what the server has
let groups;
let requests;

const respond = (data, message = '') => Promise.resolve({ data: { success: true, data: JSON.parse(JSON.stringify(data)), message } });
const reject = (error) => Promise.reject(Object.assign(new Error(error), { response: { data: { error } } }));
const findBill = (url) => bills.find(bill => bill.id === Number(url.match(/\/bills\/(\d+)/)[1]));
const setCost = (bill, entry) => {
  bill.costs = [...bill.costs.filter(c => c.year !== entry.year), entry].sort((a, b) => a.year - b.year);
};

const installServer = () => {
  requests = [];
  const log = (method, url, body) => requests.push({ method, path: url.replace(/^.*?(\/bill.*)$/, '$1'), body });
  const overview = (userId) => ({ groups: userId === 1 ? groups : [], bills: bills.filter(bill => bill.user_id === userId) });
  const setGroupBills = (id, billIds) => bills.forEach(bill => {
    if (billIds.includes(bill.id)) bill.group_id = id;
    else if (bill.group_id === id) bill.group_id = null;
  });
  axios.get = (url) => respond(overview(Number(url.split('/').pop())));
  axios.post = (url, body) => {
    log('POST', url, body);
    if (url.endsWith('/bill-groups')) {
      groups.push({ id: 90 + groups.length, name: body.name, color: body.color });
      setGroupBills(groups.at(-1).id, body.bill_ids);
      return respond(overview(1), 'Group added');
    }
    if (bills.some(b => b.name.toLowerCase() === body.name.toLowerCase())) return reject(`You already have a bill called "${body.name}"`);
    const bill = { id: 100 + bills.length, user_id: body.user_id, name: body.name, color: body.color, group_id: body.group_id, shared_by: body.shared_by, costs: [cost(body.year, body.annual_amount, body.note || null)] };
    bills.push(bill);
    return respond(bill, `Bill "${bill.name}" added`);
  };
  axios.put = (url, body) => {
    log('PUT', url, body);
    if (url.endsWith('/arrangement')) return respond(null);
    if (url.includes('/bill-groups/')) {
      const group = groups.find(g => g.id === Number(url.split('/').pop()));
      Object.assign(group, body.name && { name: body.name }, body.color && { color: body.color });
      if (body.bill_ids) setGroupBills(group.id, body.bill_ids);
      return respond(overview(1), 'Group saved');
    }
    const bill = findBill(url);
    if (body.name) bill.name = body.name;
    if (body.color) bill.color = body.color;
    if (body.shared_by) bill.shared_by = body.shared_by;
    if (body.cost) {
      const latest = [...bill.costs].reverse().find(c => c.year <= body.cost.year);
      setCost(bill, cost(body.cost.year, body.cost.annual_amount ?? latest.annual_amount, body.cost.note ?? (latest?.year === body.cost.year ? latest.note : null)));
    }
    return respond(bill);
  };
  axios.delete = (url, config) => {
    log('DELETE', url, config?.data);
    if (url.includes('/bill-groups/')) {
      const id = Number(url.split('/').pop());
      groups = groups.filter(g => g.id !== id);
      setGroupBills(id, []);
      return respond(overview(1), 'Group removed');
    }
    const bill = findBill(url);
    const year = Number(url.match(/costs\/(\d+)/)?.[1]);
    if (year) {
      bill.costs = bill.costs.filter(c => c.year !== year);
    } else if (config?.data?.from_year) {
      bill.costs = bill.costs.filter(c => c.year < config.data.from_year);
      setCost(bill, cost(config.data.from_year, 0));
    } else {
      bills = bills.filter(b => b !== bill);
      return respond(null, 'deleted');
    }
    return respond(bill);
  };
};

const renderBills = async () => {
  render(<Bills users={USERS} helpTextVisible={false} />);
  await screen.findByText('Gas', { selector: '.bill-cell' });
};
// Within the table, as the image of a dragged row is briefly on the page too
const row = (name) => screen.getByText(name, { selector: '.bills-table .bill-cell' }).closest('tr');
const cellText = (name, column) => row(name).querySelector(`.col-${column}`).textContent.replace(/\s+/g, ' ').trim();
const edit = (name, column, value, { key = 'Enter' } = {}) => {
  fireEvent.doubleClick(row(name).querySelector(`.col-${column} .bill-cell`));
  const input = document.activeElement;
  if (value !== undefined) fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key });
};
const summaryText = () => document.querySelector('.bills-summary').textContent;
const comparedWith = () => screen.getAllByLabelText('Year to compare with').map(select => Number(select.value)); // summary, table
const tableText = () => [...document.querySelectorAll('.bills-table tbody tr:not(.bill-details-row)')].map(tr => {
  const name = tr.querySelector('.col-bill').textContent;
  return tr.matches('.bill-group-row') ? `[${name}]` : name;
});
/** Drag a row by its name over others; "after" holds it over their lower half. */
const drag = (name, ...targets) => {
  const handle = screen.getByText(name, { selector: '.bill-cell' });
  const dataTransfer = { setData: () => {}, setDragImage: () => {} };
  fireEvent.dragStart(handle, { dataTransfer });
  targets.forEach(([target, half]) => {
    const element = row(target);
    const event = createEvent.dragOver(element, { dataTransfer });
    Object.defineProperty(event, 'clientY', { value: half === 'after' ? 1 : -1 }); // every row is at 0 in jsdom
    fireEvent(element, event);
  });
  fireEvent.dragEnd(handle, { dataTransfer });
};
const dialog = () => within(screen.getByRole('dialog'));
const navigation = () => within(document.querySelector('.bills-navigation'));

beforeEach(() => {
  bills = [
    { id: 1, user_id: 1, name: 'Gas', costs: [cost(YEAR - 2, 1000), cost(YEAR - 1, 1200), cost(YEAR, 850, 'Used less')] },
    { id: 2, user_id: 1, name: 'Water', costs: [cost(YEAR - 1, 1100), cost(YEAR, 1300)] },
    { id: 3, user_id: 1, name: 'Phone', costs: [cost(YEAR - 1, 120)] },
    { id: 4, user_id: 1, name: 'Old car', costs: [cost(YEAR - 1, 950), cost(YEAR, 0, 'Sold it')] },
    { id: 5, user_id: 2, name: 'Gym', costs: [cost(YEAR, 600)] },
  ].map(bill => ({ ...bill, color: null, group_id: null, shared_by: 1 }));
  groups = [];
  const stored = {};
  vi.stubGlobal('localStorage', { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } });
  installServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.querySelectorAll('[role=status], [role=alert]').forEach(element => element.remove());
});

describe('Bills table', () => {
  test('shows what to put aside, the costs, changes and notes', async () => {
    await renderBills();
    expect(summaryText()).toContain('$189.17'); // 2,270 / 12
    expect(summaryText()).toContain('$2,270.00');
    expect(summaryText()).toContain('-$1,100.00');
    expect([cellText('Gas', 'cost'), cellText('Gas', 'change'), cellText('Gas', 'note')]).toEqual(['$850.00', '▼ -$350.00 (-29%)', 'Used less']);
    expect(cellText('Water', 'change')).toBe('▲ +$200.00 (+18%)');
    expect([cellText('Phone', 'cost'), cellText('Phone', 'change')]).toEqual(['$120.00', '–']); // carried over
  });

  test('saves an edited cell once, and nothing when it is cancelled or unchanged', async () => {
    await renderBills();
    edit('Water', 'cost', '1400');
    await waitFor(() => expect(cellText('Water', 'cost')).toBe('$1,400.00'));
    expect(requests).toEqual([{ method: 'PUT', path: '/bills/2', body: { cost: { year: YEAR, annual_amount: 1400 } } }]);

    edit('Water', 'cost', '5', { key: 'Escape' });
    edit('Water', 'cost');
    expect(requests).toHaveLength(1);

    edit('Water', 'note', 'Price rise');
    await waitFor(() => expect(cellText('Water', 'note')).toBe('Price rise'));
    expect(requests[1].body).toEqual({ cost: { year: YEAR, note: 'Price rise' } });
  });

  test('refuses a negative cost', async () => {
    await renderBills();
    edit('Water', 'cost', '-5');
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a cost of zero or more');
    expect(requests).toEqual([]);
  });

  test('shows and takes monthly amounts, stored per year and without rounding', async () => {
    await renderBills();
    fireEvent.click(navigation().getByRole('button', { name: 'Monthly' }));
    expect(cellText('Water', 'cost')).toBe('$108.33');
    edit('Water', 'cost');
    expect(requests).toEqual([]);
    edit('Phone', 'cost', '12.50');
    await waitFor(() => expect(cellText('Phone', 'cost')).toBe('$12.50'));
    expect(requests[0].body.cost.annual_amount).toBe(150);
  });

  test('starts the next year with the same costs and hides stopped bills', async () => {
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(document.querySelector('.help-text')).toBeNull();
    expect([cellText('Gas', 'cost'), cellText('Gas', 'note')]).toEqual(['$850.00', 'Add note']);
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.queryByText('Old car', { selector: '.bill-cell' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show 1 bill you no longer pay/ }));
    expect(row('Old car')).toBeInTheDocument();

    edit('Gas', 'cost', '900');
    await waitFor(() => expect(cellText('Gas', 'change')).toBe('▲ +$50.00 (+6%)'));
    expect(bills[0].costs.at(-1)).toEqual(cost(YEAR + 1, 900));
  });

  test('compares with the latest year that has costs, skipping years without any', async () => {
    bills = [{ id: 1, user_id: 1, name: 'Gas', color: null, group_id: null, shared_by: 1, costs: [cost(YEAR - 3, 1200), cost(YEAR - 2, 850)] }];
    await renderBills();
    expect(comparedWith()).toEqual([YEAR - 2, YEAR - 2]);
    expect(cellText('Gas', 'change')).toBe('–');

    edit('Gas', 'cost', '900');
    await waitFor(() => expect(cellText('Gas', 'change')).toBe('▲ +$50.00 (+6%)'));
    expect(comparedWith()).toEqual([YEAR - 2, YEAR - 2]);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(comparedWith()).toEqual([YEAR, YEAR]); // which has a cost now
  });

  test('compares with a chosen year, and remembers it until the default is chosen again', async () => {
    await renderBills();
    expect(comparedWith()).toEqual([YEAR - 1, YEAR - 1]);
    const [inSummary, inHeader] = screen.getAllByLabelText('Year to compare with');
    expect([...inHeader.options].map(option => option.value)).toEqual([YEAR - 1, YEAR - 2].map(String));
    fireEvent.change(inHeader, { target: { value: YEAR - 2 } });
    expect(comparedWith()).toEqual([YEAR - 2, YEAR - 2]);
    expect(cellText('Gas', 'change')).toBe('▼ -$150.00 (-15%)');
    expect(cellText('Water', 'change')).toBe('New');
    expect(summaryText()).toContain('+$1,270.00');

    cleanup();
    await renderBills();
    expect(comparedWith()).toEqual([YEAR - 2, YEAR - 2]);
    fireEvent.click(screen.getByRole('button', { name: 'Prev' }));
    fireEvent.click(screen.getByRole('button', { name: 'Prev' }));
    expect(screen.queryByLabelText('Year to compare with')).toBeNull(); // nothing before the first year
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(comparedWith()).toEqual([YEAR - 2, YEAR - 2]);

    fireEvent.change(screen.getAllByLabelText('Year to compare with')[0], { target: { value: YEAR } });
    fireEvent.click(screen.getByRole('button', { name: 'Prev' }));
    expect(comparedWith()).toEqual([YEAR - 1, YEAR - 1]); // follows the year shown again
    expect(inSummary).not.toBeInTheDocument();
  });

  test('keeps a stopped bill in the table while it explains the change', async () => {
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(tableText()).toEqual(['Gas', 'Water', 'Phone']);
    fireEvent.change(screen.getAllByLabelText('Year to compare with')[0], { target: { value: YEAR - 1 } });
    expect(tableText()).toEqual(['Gas', 'Water', 'Phone', 'Old car']);
    expect(cellText('Old car', 'change')).toBe('▼ -$950.00 (-100%)');
  });

  test('shows help only when it is asked for', async () => {
    const { rerender } = render(<Bills users={USERS} helpTextVisible={false} />);
    await screen.findByText('Gas', { selector: '.bill-cell' });
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Prev' })); // before the first cost
    expect(document.querySelector('.help-text')).toBeNull();
    rerender(<Bills users={USERS} helpTextVisible />);
    expect(screen.getByText(/Nothing entered for/)).toBeInTheDocument();
    expect(screen.getByText(/Click a colored dot/)).toBeInTheDocument();
  });

  test('sorts by a column, and a third click brings back the own order', async () => {
    await renderBills();
    const names = () => [...document.querySelectorAll('tbody .col-bill')].map(cell => cell.textContent);
    expect(names()).toEqual(['Gas', 'Water', 'Phone', 'Old car']);
    fireEvent.click(screen.getByRole('button', { name: 'Cost per year' }));
    expect(names()).toEqual(['Water', 'Gas', 'Phone', 'Old car']);
    fireEvent.click(screen.getByRole('button', { name: 'Cost per year' }));
    expect(names()).toEqual(['Old car', 'Phone', 'Gas', 'Water']);
    fireEvent.click(screen.getByRole('button', { name: 'Cost per year' }));
    expect(names()).toEqual(['Gas', 'Water', 'Phone', 'Old car']);
  });

  test('keeps the bills of each person apart', async () => {
    await renderBills();
    const picker = screen.getByLabelText('Whose bills');
    expect(within(picker).getAllByRole('option').map(option => option.textContent)).toEqual(['Alex', 'Sam']);
    fireEvent.change(picker, { target: { value: '2' } });
    await screen.findByText('Gym', { selector: '.bill-cell' });
    expect(screen.queryByText('Gas', { selector: '.bill-cell' })).toBeNull();
  });
});

describe('Bill dialogs', () => {
  test('adds a bill with a monthly amount, and keeps the form open when it is refused', async () => {
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));
    fireEvent.change(dialog().getByLabelText('Bill'), { target: { value: 'gas' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Monthly' }));
    fireEvent.change(dialog().getByLabelText(/^Cost in/), { target: { value: '13.99' } });
    expect(dialog().getByText(/\$167\.88 per year is \$13\.99 per month/)).toBeInTheDocument();
    fireEvent.click(dialog().getByRole('button', { name: 'Add bill' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You already have a bill called "gas"');

    fireEvent.change(dialog().getByLabelText('Bill'), { target: { value: 'Music' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Add bill' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests.at(-1).body).toEqual({ user_id: 1, name: 'Music', color: BILL_COLORS[4].value, group_id: null, shared_by: 1, year: YEAR, annual_amount: 167.88, note: '' });
    expect(cellText('Music', 'change')).toBe('New');
    expect(summaryText()).toContain(`includes 1 without a ${YEAR - 1} cost`);
  });

  test('shows the history of a bill, edits it, and clears one year', async () => {
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'History of Gas' }));
    const details = document.querySelector('.bill-details');
    expect([...details.querySelectorAll('.bill-history-row strong')].map(year => year.textContent)).toEqual([YEAR, YEAR - 1, YEAR - 2].map(String));

    fireEvent.click(screen.getByRole('button', { name: `Edit ${YEAR}` }));
    fireEvent.click(dialog().getByRole('button', { name: 'Monthly' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Annual' }));
    expect(dialog().getByLabelText(/^Cost in/)).toHaveValue(850); // not rounded through 70.83
    fireEvent.change(dialog().getByLabelText(/^Note for/), { target: { value: 'New plan' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bills[0].costs.at(-1)).toEqual(cost(YEAR, 850, 'New plan')));

    fireEvent.click(await screen.findByRole('button', { name: `Clear ${YEAR - 2}` }));
    fireEvent.click(screen.getByRole('button', { name: `Clear ${YEAR - 2}` }));
    await waitFor(() => expect(bills[0].costs).toHaveLength(2));
  });

  test('stops a bill with history, and deletes one completely', async () => {
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'History of Gas' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove bill' }));
    fireEvent.click(dialog().getByRole('button', { name: `Stop from ${YEAR}` }));
    await waitFor(() => expect(cellText('Gas', 'cost')).toBe('$0.00'));
    expect(requests.at(-1)).toEqual({ method: 'DELETE', path: '/bills/1', body: { from_year: YEAR } });

    fireEvent.click(screen.getByRole('button', { name: 'History of Water' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove bill' }));
    fireEvent.click(dialog().getByLabelText(/Delete it completely/));
    fireEvent.click(dialog().getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Water', { selector: '.bill-cell' })).toBeNull());
    expect(requests.at(-1)).toEqual({ method: 'DELETE', path: '/bills/2', body: undefined });
  });
});

describe('Shared bills', () => {
  const shareWater = async () => {
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'History of Water' }));
    fireEvent.click(screen.getByRole('button', { name: `Edit ${YEAR}` }));
    expect(dialog().getByRole('option', { name: '2 people, everyone in this app' })).toBeInTheDocument();
    fireEvent.change(dialog().getByLabelText('Paid by'), { target: { value: '2' } });
    expect(dialog().getByText('Your share is $650.00 per year, or $54.17 per month.')).toBeInTheDocument();
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(cellText('Water', 'share')).toBe('÷ 2 $650.00'));
  };

  test('puts aside only the share of the user, and keeps the full cost', async () => {
    await renderBills();
    expect(document.querySelector('.col-share')).toBeNull(); // nothing is shared yet
    cleanup();
    await shareWater();
    expect(requests.at(-1).body).toMatchObject({ shared_by: 2, cost: { annual_amount: 1300 } });
    expect([cellText('Water', 'cost'), cellText('Water', 'change')]).toEqual(['$1,300.00', '▲ +$100.00 (+18%)']);
    expect(cellText('Gas', 'share')).toBe('$850.00');
    expect(summaryText()).toContain('$135.00'); // (850 + 650 + 120) / 12
    expect(summaryText()).toContain('$1,620.00your share of $2,270.00');
    const total = document.querySelector('.bills-table tfoot');
    expect(['cost', 'share', 'change'].map(column => total.querySelector(`.col-${column}`).textContent.trim())).toEqual(['$2,270.00', '$1,620.00', '▼ -$1,200.00 (-43%)']);
    expect(document.querySelector('.bill-history-row').textContent).toContain('$1,300.00$650.00 your share');

    edit('Water', 'cost', '1400'); // still the full cost
    await waitFor(() => expect(cellText('Water', 'share')).toBe('÷ 2 $700.00'));
    expect(requests.at(-1).body.cost.annual_amount).toBe(1400);
  });

  test('changes who shares a bill from its share, without recording a cost that carries over', async () => {
    await shareWater();
    fireEvent.click(row('Phone').querySelector('.bill-share'));
    fireEvent.change(dialog().getByLabelText('Paid by'), { target: { value: '3' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(cellText('Phone', 'share')).toBe('÷ 3 $40.00'));
    expect(requests.at(-1).body.shared_by).toBe(3);
    expect(requests.at(-1).body.cost).toBeUndefined();
    expect(bills[2].costs).toEqual([cost(YEAR - 1, 120)]);
  });

  test('adds a shared bill, and shows both amounts of a group', async () => {
    groups = [{ id: 7, name: 'Utilities' }];
    bills[0].group_id = 7;
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));
    fireEvent.change(dialog().getByLabelText('Bill'), { target: { value: 'Council rates' } });
    fireEvent.change(dialog().getByLabelText('Paid by'), { target: { value: '2' } });
    fireEvent.change(dialog().getByLabelText(/^Full cost in/), { target: { value: '1800' } });
    fireEvent.change(dialog().getByLabelText('Group'), { target: { value: '7' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Add bill' }));
    await waitFor(() => expect(cellText('Council rates', 'share')).toBe('÷ 2 $900.00'));
    expect(requests.at(-1).body).toMatchObject({ shared_by: 2, annual_amount: 1800 });
    expect([cellText('Utilities', 'cost'), cellText('Utilities', 'share')]).toEqual(['$2,650.00', '$1,750.00']);
  });

  test('draws the share in the chart and mentions the full cost', async () => {
    await shareWater();
    const dataset = chart.props.data.datasets.find(d => d.label === 'Water');
    expect(dataset.data).toEqual([null, 550, 650]);
    expect(chart.props.options.plugins.tooltip.callbacks.afterLabel({ dataset, dataIndex: 2 })).toEqual(['Your share of $1,300.00', `$100.00 more than ${YEAR - 1}`]);
  });
});

describe('Bill groups', () => {
  const inUtilities = () => {
    groups = [{ id: 7, name: 'Utilities' }, { id: 8, name: 'Car' }];
    bills[0].group_id = 7;
    bills[3].group_id = 8;
  };
  const arrangement = () => {
    const { path, body } = requests.at(-1);
    expect(path).toBe('/bills/1/arrangement');
    return [body.group_ids.join(), body.bills.map(bill => `${bill.id}:${bill.group_id ?? '-'}`).join(' ')];
  };

  test('makes a group of chosen bills and shows its totals', async () => {
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'New Group' }));
    fireEvent.change(dialog().getByLabelText('Group'), { target: { value: 'Utilities' } });
    fireEvent.click(dialog().getByLabelText('Gas'));
    fireEvent.click(dialog().getByLabelText('Water'));
    fireEvent.click(dialog().getByRole('button', { name: 'Add group' }));
    await waitFor(() => expect(tableText()).toEqual(['[Utilities]', 'Gas', 'Water', '[Not in a group]', 'Phone', 'Old car']));
    expect(requests).toEqual([{ method: 'POST', path: '/bill-groups', body: { user_id: 1, name: 'Utilities', color: BILL_COLORS[4].value, bill_ids: [1, 2] } }]);
    expect([cellText('Utilities', 'cost'), cellText('Utilities', 'change')]).toEqual(['$2,150.00', '▼ -$150.00 (-7%)']);
    expect(summaryText()).toContain('$2,270.00'); // the same total as before
  });

  test('drags a bill into a group, next to another bill or onto the heading', async () => {
    inUtilities();
    await renderBills();
    expect(tableText()).toEqual(['[Utilities]', 'Gas', '[Car]', 'Old car', '[Not in a group]', 'Water', 'Phone']);
    drag('Phone', ['Water', 'before'], ['Gas', 'after']);
    expect(tableText()).toEqual(['[Utilities]', 'Gas', 'Phone', '[Car]', 'Old car', '[Not in a group]', 'Water']);
    expect(arrangement()).toEqual(['7,8', '1:7 3:7 2:- 4:8']);

    drag('Water', ['Car']);
    expect(arrangement()).toEqual(['7,8', '2:8 1:7 3:7 4:8']);
    expect(tableText()).toEqual(['[Utilities]', 'Gas', 'Phone', '[Car]', 'Water', 'Old car']); // none left without a group
    expect(requests).toHaveLength(2);
  });

  test('drags a bill out of its group, and shows an empty group as a place to drop bills', async () => {
    inUtilities();
    await renderBills();
    drag('Gas', ['Not in a group']);
    expect(tableText()).toEqual(['[Utilities]', '[Car]', 'Old car', '[Not in a group]', 'Gas', 'Water', 'Phone']);
    expect(screen.getByText(/Drag bills here/)).toBeInTheDocument();
  });

  test('drags a whole group', async () => {
    inUtilities();
    await renderBills();
    drag('Car', ['Utilities', 'before']);
    expect(tableText().slice(0, 4)).toEqual(['[Car]', 'Old car', '[Utilities]', 'Gas']);
    expect(arrangement()[0]).toBe('8,7');
  });

  test('saves nothing when a bill is put back', async () => {
    await renderBills();
    drag('Gas', ['Gas', 'after'], ['Water', 'before']);
    expect(requests).toEqual([]);
  });

  test('goes back to the saved order when saving fails', async () => {
    inUtilities();
    await renderBills();
    axios.put = () => reject('Your bills were changed somewhere else. Try again');
    drag('Water', ['Gas', 'before']);
    expect(await screen.findByRole('alert')).toHaveTextContent('changed somewhere else');
    await waitFor(() => expect(tableText()).toEqual(['[Utilities]', 'Gas', '[Car]', 'Old car', '[Not in a group]', 'Water', 'Phone']));
  });

  test('in a sorted table only moves bills between groups', async () => {
    inUtilities();
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'Cost per year' }));
    drag('Phone', ['Water', 'before']);
    expect(requests).toEqual([]);
    drag('Water', ['Gas', 'after']);
    expect(tableText()).toEqual(['[Utilities]', 'Water', 'Gas', '[Car]', 'Old car', '[Not in a group]', 'Phone']);
  });

  test('hides the bills of a group and remembers it, but still takes a dragged bill', async () => {
    inUtilities();
    await renderBills();
    const toggle = () => fireEvent.click(screen.getByRole('button', { name: 'Bills in Utilities' }));
    toggle();
    expect(tableText()).not.toContain('Gas');
    expect(cellText('Utilities', 'cost')).toBe('$850.00');
    drag('Water', ['Utilities']);
    expect(tableText()).toEqual(['[Utilities]', '[Car]', 'Old car', '[Not in a group]', 'Phone']);
    expect(cellText('Utilities', 'cost')).toBe('$2,150.00');

    cleanup();
    render(<Bills users={USERS} helpTextVisible={false} />);
    await screen.findByText('Utilities', { selector: '.bill-cell' });
    expect(tableText()).not.toContain('Gas');
    toggle();
    expect(tableText()).toContain('Gas');
  });

  test('renames a group, changes its bills, and removes it without its bills', async () => {
    inUtilities();
    await renderBills();
    edit('Utilities', 'bill', 'Energy');
    await waitFor(() => expect(row('Energy')).toBeInTheDocument());
    expect(requests.at(-1)).toEqual({ method: 'PUT', path: '/bill-groups/7', body: { name: 'Energy' } });

    fireEvent.click(screen.getByRole('button', { name: 'Edit group Energy' }));
    expect(dialog().getByLabelText('Gas')).toBeChecked();
    fireEvent.click(dialog().getByLabelText('Old car (now in Car)'));
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(tableText().slice(0, 4)).toEqual(['[Energy]', 'Gas', 'Old car', '[Car]']));

    fireEvent.click(screen.getByRole('button', { name: 'Edit group Energy' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Remove group' }));
    await waitFor(() => expect(tableText()).toEqual(['[Car]', '[Not in a group]', 'Gas', 'Water', 'Phone', 'Old car']));
  });

  test('chooses the group in the bill form', async () => {
    inUtilities();
    await renderBills();
    fireEvent.click(screen.getByRole('button', { name: 'History of Water' }));
    fireEvent.click(screen.getByRole('button', { name: `Edit ${YEAR}` }));
    fireEvent.change(dialog().getByLabelText('Group'), { target: { value: '7' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests.at(-1).body.group_id).toBe(7);
  });
});

describe('Bill colors', () => {
  const dot = (name) => screen.getByRole('button', { name: `Change the color of ${name}` });
  const dotColor = (name) => dot(name).firstChild.style.backgroundColor;
  const lineColor = (name) => chart.props.data.datasets.find(dataset => dataset.label === name).borderColor;

  test('gives every bill its own color, the same in the table and the chart', async () => {
    await renderBills();
    const colors = ['Gas', 'Water', 'Phone', 'Old car'].map(lineColor);
    expect(colors).toEqual(BILL_COLORS.slice(0, 4).map(color => color.value));
    expect(dotColor('Gas')).toBe('rgb(47, 134, 232)');
  });

  test('changes a color from its dot, to a default or a custom one', async () => {
    await renderBills();
    fireEvent.click(dot('Water'));
    expect(dialog().getByRole('button', { name: 'Orange' })).toHaveAttribute('aria-pressed', 'true');
    expect(dialog().getByRole('button', { name: 'Blue, used by Gas' })).toBeInTheDocument();
    fireEvent.click(dialog().getByRole('button', { name: 'Red' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests).toEqual([{ method: 'PUT', path: '/bills/2', body: { color: '#e5484d' } }]);
    expect(lineColor('Water')).toBe('#e5484d');
    expect(lineColor('Gas')).toBe('#2f86e8');

    fireEvent.click(dot('Gas'));
    const custom = dialog().getByLabelText('Custom');
    fireEvent.input(custom, { target: { value: '#111111' } }); // still choosing
    expect(requests).toHaveLength(1);
    fireEvent.change(custom, { target: { value: '#123456' } });
    await waitFor(() => expect(lineColor('Gas')).toBe('#123456'));
    expect(requests).toHaveLength(2);
  });

  test('changes the color of a group, and of a bill in its form', async () => {
    groups = [{ id: 7, name: 'Utilities', color: '#a4ba8a' }];
    bills[0].group_id = 7;
    await renderBills();
    fireEvent.click(dot('Utilities'));
    fireEvent.click(dialog().getByRole('button', { name: 'Plum' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests).toEqual([{ method: 'PUT', path: '/bill-groups/7', body: { color: '#864c79' } }]);

    fireEvent.click(screen.getByRole('button', { name: 'History of Phone' }));
    fireEvent.click(screen.getByRole('button', { name: `Edit ${YEAR}` }));
    fireEvent.click(dialog().getByRole('button', { name: 'Brown' }));
    expect(requests).toHaveLength(1); // saved with the rest of the form
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(lineColor('Phone')).toBe('#9c470d'));
  });
});

describe('Bills chart', () => {
  const datasets = () => chart.props.data.datasets;
  const drawn = () => datasets().map(dataset => dataset.label);
  const chip = (name) => within(screen.getByRole('group', { name: 'Bills to show' })).getByRole('button', { name });
  const tooltip = (label, dataIndex) => {
    const dataset = datasets().find(d => d.label === label);
    const { callbacks } = chart.props.options.plugins.tooltip;
    return [callbacks.label({ dataset, parsed: { y: dataset.data[dataIndex] } }), ...callbacks.afterLabel({ dataset, dataIndex })];
  };

  test('draws every bill, and explains each point', async () => {
    await renderBills();
    expect(chart.props.data.labels).toEqual([YEAR - 2, YEAR - 1, YEAR].map(String));
    expect(drawn()).toEqual(['Gas', 'Water', 'Phone', 'Old car']);
    expect(datasets()[1].data).toEqual([null, 1100, 1300]);
    expect(tooltip('Gas', 2)).toEqual(['Gas: $850.00 per year', `$350.00 less than ${YEAR - 1}`, 'Used less']);
    expect(tooltip('Phone', 2)).toEqual(['Phone: $120.00 per year', `Not updated, same as ${YEAR - 1}`]);
    fireEvent.click(navigation().getByRole('button', { name: 'Monthly' }));
    expect(tooltip('Water', 2)[0]).toBe('Water: $108.33 per month');
  });

  test('fades the other bills when one is pointed at', async () => {
    await renderBills();
    const hover = (elements) => React.act(() => chart.props.options.onHover({}, elements, { data: chart.props.data }));
    const faded = () => datasets().filter(d => d.borderColor.length === 9).map(d => d.label); // with an opacity
    hover([{ datasetIndex: 1 }]);
    expect(faded()).toEqual(['Gas', 'Phone', 'Old car']);
    fireEvent.mouseLeave(document.querySelector('.bills-chart-canvas'));
    expect(faded()).toEqual([]);
  });

  test('shows only the chosen bills, in the same colors', async () => {
    await renderBills();
    const colorOf = (name) => datasets().find(dataset => dataset.label === name).borderColor;
    const water = colorOf('Water');
    ['Gas', 'Water', 'Phone'].forEach(name => fireEvent.click(chip(name)));
    expect(drawn()).toEqual(['Gas', 'Water', 'Phone']);
    fireEvent.click(chip('Gas'));
    expect(drawn()).toEqual(['Water', 'Phone']);
    expect(colorOf('Water')).toBe(water);
    fireEvent.click(chip('All bills together'));
    expect(tooltip('All bills together', 2)).toEqual(['All bills together: $2,270.00 per year', `$1,100.00 less than ${YEAR - 1}`]);
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(drawn()).toHaveLength(4);
  });

  test('can show a group as one line', async () => {
    groups = [{ id: 7, name: 'Utilities' }];
    bills[0].group_id = 7;
    bills[1].group_id = 7;
    await renderBills();
    expect(drawn()).toEqual(['Gas', 'Water', 'Phone', 'Old car']);
    fireEvent.click(chip('Utilities together'));
    expect(datasets().map(dataset => dataset.data)).toEqual([[1000, 2300, 2150]]);
  });
});
