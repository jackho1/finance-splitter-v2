import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { getApiUrl } from './utils/apiUtils';
import {
  FREQUENCIES, fromAnnual, getBillHistory, getBillYear, getCompareYears, getPreviousYear, moveBillNextTo, moveBillToGroup,
  moveGroupNextTo, OWN_ORDER, sortBillYears, splitByGroup, summarizeYear, toAnnual,
} from './utils/bills';
import { getBillColor } from './utils/billColors';
import { createDragImage } from './utils/dragAndDropUtils';
import { formatMoney } from './utils/money';
import { notify, notifyError } from './utils/notify';
import { BillColorModal } from './components/BillColorPicker';
import { BillFormModal } from './components/BillFormModal';
import { BillGroupModal } from './components/BillGroupModal';
import { BillsChart } from './components/BillsChart';
import { FrequencyToggle } from './components/FrequencyToggle';
import { RemoveBillModal } from './components/RemoveBillModal';
import './ModernTables.css';
import './SortableTableHeaders.css';
import './Bills.css';

const FREQUENCY_KEY = 'bills_frequency';
const COLLAPSED_KEY = 'bills_collapsed_groups';
const COMPARE_YEAR_KEY = 'bills_compare_year';
const NO_GROUPS = [];

const HelpText = ({ children, isVisible }) => {
  if (!isVisible) return null;
  return (
    <div className="help-text">
      <div className="help-text-icon" style={{ lineHeight: 0, marginBottom: 0 }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16V12M12 8H12.01" strokeLinecap="round" />
        </svg>
      </div>
      <div className="help-text-content">{children}</div>
    </div>
  );
};

/**
 * Table cell that turns into an input on double-click, or on Enter when focused.
 * With dragProps, its row can be dragged by this cell.
 */
const EditableCell = ({ value, label, inputProps, dragProps, onSave, className = '', title, children }) => {
  const [draft, setDraft] = useState(null); // null while not editing
  const isEditing = draft !== null;

  const finish = (shouldSave) => {
    if (!isEditing) return;
    setDraft(null);
    if (shouldSave && draft.trim() !== value) onSave(draft.trim());
  };

  if (isEditing) {
    return (
      <input
        className="modern-input"
        aria-label={label}
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(true);
          if (e.key === 'Escape') finish(false);
        }}
        {...inputProps}
      />
    );
  }
  return (
    <div
      className={`bill-cell editable-cell ${dragProps ? 'draggable' : ''} ${className}`}
      role="button"
      tabIndex={0}
      aria-label={`${label}, edit`}
      title={title || `Double-click to edit${dragProps ? ', or drag to move' : ''}`}
      {...dragProps}
      onDoubleClick={() => setDraft(value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
          e.preventDefault();
          setDraft(value);
        }
      }}
    >
      {children}
    </div>
  );
};

/** Difference with an earlier year: more is marked red, less green. */
const Change = ({ change, previousAmount, frequency }) => {
  if (!change) return <span className="bill-change">–</span>;
  const percentage = previousAmount > 0 ? ` (${change > 0 ? '+' : '-'}${Math.abs(Math.round((change / previousAmount) * 100))}%)` : '';
  return (
    <span className={`bill-change ${change > 0 ? 'more' : 'less'}`}>
      <span aria-hidden="true">{change > 0 ? '▲' : '▼'}</span>{' '}
      {change > 0 ? '+' : ''}{formatMoney(fromAnnual(change, frequency))}{percentage}
    </span>
  );
};

/** The year that changes are compared with, to choose another one. Plain text without any earlier costs. */
const CompareYear = ({ years, value, onChange }) => (years.length ? (
  <select className="bill-compare-year" aria-label="Year to compare with" title="Compare with another year" value={value} onChange={(e) => onChange(Number(e.target.value))}>
    {years.map(year => <option key={year} value={year}>{year}</option>)}
  </select>
) : value);

/** What the user pays of a cost. Shared ones show by how many it is divided. */
const Share = ({ amount, sharedBy, frequency }) => (
  <>
    {sharedBy > 1 && <span className="app-muted">÷ {sharedBy}</span>} {amount !== null && formatMoney(fromAnnual(amount, frequency))}
  </>
);

/** All years of one bill, with its actions. */
const BillDetails = ({ billYear, frequency, onEdit, onRemove, onForgetYear }) => {
  const [confirmingYear, setConfirmingYear] = useState(null);
  const { bill, year } = billYear;
  const isShared = bill.shared_by > 1;
  return (
    <div className={`bill-details ${isShared ? 'shared' : ''}`}>
      <ul className="app-list">
        {getBillHistory(bill, year).map(row => (
          <li key={row.year} className="bill-history-row">
            <strong>{row.year}</strong>
            <span className={row.isCarriedOver ? 'app-muted' : ''}>{formatMoney(fromAnnual(row.amount, frequency))}</span>
            {isShared && <span>{formatMoney(fromAnnual(row.share, frequency))} <span className="app-muted">your share</span></span>}
            <Change change={row.change} previousAmount={row.previousShare} frequency={frequency} />
            <span className="app-muted bill-note">{row.isCarriedOver ? `Same as ${row.carriedOverFrom}` : row.note}</span>
            {!row.isCarriedOver && bill.costs.length > 1 && (
              confirmingYear === row.year ? (
                <span className="app-row">
                  <button type="button" className="app-button danger" onClick={() => onForgetYear(row.year)}>Clear {row.year}</button>
                  <button type="button" className="app-button" onClick={() => setConfirmingYear(null)}>Keep</button>
                </span>
              ) : (
                <button
                  type="button"
                  className="app-button"
                  title={`Remove the cost and note entered for ${row.year}`}
                  aria-label={`Clear ${row.year}`}
                  onClick={() => setConfirmingYear(row.year)}
                >
                  Clear
                </button>
              )
            )}
          </li>
        ))}
      </ul>
      <div className="app-row" style={{ marginTop: '10px' }}>
        <button type="button" className="app-button primary" onClick={onEdit}>Edit {year}</button>
        <button type="button" className="app-button danger" onClick={onRemove}>Remove bill</button>
      </div>
    </div>
  );
};

const ExpandButton = ({ isExpanded, label, title, onClick }) => (
  <button type="button" className="bill-expand" aria-expanded={isExpanded} aria-label={label} title={title} onClick={onClick}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ transform: isExpanded ? 'rotate(180deg)' : 'none' }}>
      <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </button>
);

const ColorButton = ({ item, onClick }) => (
  <button type="button" className="bill-color" aria-label={`Change the color of ${item.name}`} title="Change color" onClick={onClick}>
    <span style={{ backgroundColor: getBillColor(item) }} />
  </button>
);

const isInLowerHalf = (e, top, bottom) => e.clientY > (top + bottom) / 2;

/** Heading of a group with its totals, or of the bills without a group. */
const GroupRow = ({ section: { group, rows, visibleRows }, frequency, hasShares, isDragged, isCollapsed, dragProps, onDragOver, onToggle, onRename, onRecolor, onEdit }) => {
  const { total, fullTotal, change, previousTotal } = summarizeYear(rows);
  return (
    <tr className={`bill-group-row ${isDragged ? 'dragging' : ''}`} data-group={group?.id} onDragOver={onDragOver}>
      <td className="col-bill">
        {group ? (
          <div className="bill-name">
            <ColorButton item={group} onClick={onRecolor} />
            <EditableCell value={group.name} label={`Name of group ${group.name}`} inputProps={{ maxLength: 100 }} dragProps={dragProps} onSave={onRename}>
              {group.name}
            </EditableCell>
          </div>
        ) : <div className="bill-cell">Not in a group</div>}
      </td>
      <td className="col-cost"><div className="bill-cell">{formatMoney(fromAnnual(fullTotal, frequency))}</div></td>
      {hasShares && (
        <td className={`col-share ${total !== fullTotal ? 'shared' : ''}`}><div className="bill-cell">{formatMoney(fromAnnual(total, frequency))}</div></td>
      )}
      <td className="col-change"><Change change={change} previousAmount={previousTotal} frequency={frequency} /></td>
      <td className="col-note">
        <div className="bill-note-cell">
          <span className="bill-cell app-muted">{visibleRows.length} bill{visibleRows.length === 1 ? '' : 's'}</span>
          {group && (
            <>
              <button type="button" className="app-button" aria-label={`Edit group ${group.name}`} onClick={onEdit}>Edit</button>
              <ExpandButton isExpanded={!isCollapsed} label={`Bills in ${group.name}`} title={isCollapsed ? 'Show its bills' : 'Hide its bills'} onClick={onToggle} />
            </>
          )}
        </div>
      </td>
    </tr>
  );
};

const BillRow = ({
  billYear, frequency, hasShares, isNew, isExpanded, isDragged, dragProps, onDragOver, onToggle, onSave, onRecolor, onEdit, onRemove, onForgetYear,
}) => {
  const { bill, year, amount, share, note, isCarriedOver, carriedOverFrom, change, previousShare } = billYear;
  const amountText = amount === null ? '' : String(fromAnnual(amount, frequency));

  const saveAmount = (text) => {
    const annualAmount = toAnnual(text, frequency);
    if (!(annualAmount >= 0)) notify('Enter a cost of zero or more', 'error');
    else onSave(bill, { cost: { year, annual_amount: annualAmount } });
  };

  return (
    <>
      <tr
        className={`${isExpanded ? 'expanded' : ''} ${isDragged ? 'dragging' : ''} ${bill.group_id ? 'in-group' : ''}`}
        data-group={bill.group_id}
        onDragOver={(e) => {
          const { top, bottom } = e.currentTarget.getBoundingClientRect();
          onDragOver(e, isInLowerHalf(e, top, bottom));
        }}
      >
        <td className="col-bill">
          <div className="bill-name">
            <ColorButton item={bill} onClick={onRecolor} />
            <EditableCell value={bill.name} label={`Name of ${bill.name}`} inputProps={{ maxLength: 100 }} dragProps={dragProps} onSave={(name) => onSave(bill, { name })}>
              {bill.name}
            </EditableCell>
          </div>
        </td>
        <td className="col-cost">
          <EditableCell
            value={amountText}
            label={`${year} cost of ${bill.name} ${FREQUENCIES[frequency].per}`}
            title={isCarriedOver ? `Same as ${carriedOverFrom}. Double-click to update it for ${year}` : undefined}
            className={isCarriedOver ? 'carried-over' : ''}
            inputProps={{ type: 'number', min: 0, step: '0.01' }}
            onSave={saveAmount}
          >
            {amount === null ? <span className="bill-hint">Add cost</span> : formatMoney(fromAnnual(amount, frequency))}
          </EditableCell>
        </td>
        {hasShares && (
          <td className={`col-share ${bill.shared_by > 1 ? 'shared' : ''}`}>
            <button type="button" className="bill-cell bill-share" title="Change who shares this bill" onClick={onEdit}>
              <Share amount={share} sharedBy={bill.shared_by} frequency={frequency} />
            </button>
          </td>
        )}
        <td className="col-change">
          {isNew ? <span className="bill-change">New</span> : <Change change={change} previousAmount={previousShare} frequency={frequency} />}
        </td>
        <td className="col-note">
          <div className="bill-note-cell">
            {amount === null ? <span /> : (
              <EditableCell value={note} label={`${year} note for ${bill.name}`} inputProps={{ maxLength: 500 }} onSave={(text) => onSave(bill, { cost: { year, note: text } })}>
                <span className="bill-note">{note || <span className="bill-hint">Add note</span>}</span>
              </EditableCell>
            )}
            <ExpandButton isExpanded={isExpanded} label={`History of ${bill.name}`} title="Show every year, edit or remove" onClick={onToggle} />
          </div>
        </td>
      </tr>
      {isExpanded && (
        <tr className="bill-details-row" data-group={bill.group_id} onDragOver={(e) => onDragOver(e, true)}>
          <td colSpan={hasShares ? 5 : 4}>
            <BillDetails billYear={billYear} frequency={frequency} onEdit={onEdit} onRemove={onRemove} onForgetYear={onForgetYear} />
          </td>
        </tr>
      )}
    </>
  );
};

/** Sorts from high to low, then from low to high, then back to the user's own order. */
const SortHeader = ({ column, sortBy, onSort, className, children, after }) => {
  const [active, direction] = sortBy.split('-');
  const isActive = active === column;
  const next = !isActive ? `${column}-desc` : direction === 'desc' ? `${column}-asc` : OWN_ORDER;
  return (
    <th className={className} aria-sort={isActive ? (direction === 'desc' ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="bill-sort" onClick={() => onSort(next)}>
        {children}
        <span className={`sort-indicator ${isActive ? 'active' : ''}`}>
          <span className={`sort-arrow up ${isActive && direction === 'asc' ? 'active' : ''}`} />
          <span className={`sort-arrow down ${isActive && direction === 'desc' ? 'active' : ''}`} />
        </span>
      </button>
      {after && <span className="bill-sort-after">{after}</span>}
    </th>
  );
};

// How the answer to a change becomes part of { groups, bills }
const mergeBill = (prev, bill) => ({
  ...prev,
  bills: prev.bills.some(b => b.id === bill.id) ? prev.bills.map(b => (b.id === bill.id ? bill : b)) : [...prev.bills, bill],
});
const mergeOverview = (_prev, overview) => overview;

const readCollapsedIds = () => {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSED_KEY)) || [];
  } catch {
    return [];
  }
};

/** Works out how much to put aside for bills, and how each bill changes from year to year. */
const Bills = ({ helpTextVisible, users }) => {
  const currentYear = new Date().getFullYear();
  const people = users.filter(user => user.username !== 'default' && user.is_active);
  const [chosenUserId, setChosenUserId] = useState(null);
  const userId = chosenUserId ?? people[0]?.id;

  const [data, setData] = useState(null); // { groups, bills } in the user's order, null while loading
  const bills = data?.bills;
  const groups = data?.groups || NO_GROUPS;
  const [year, setYear] = useState(currentYear);
  const [chosenCompareYear, setChosenCompareYear] = useState(() => Number(localStorage.getItem(COMPARE_YEAR_KEY)) || null);
  const [frequency, setFrequency] = useState(() => (localStorage.getItem(FREQUENCY_KEY) === 'monthly' ? 'monthly' : 'annual'));
  const [sortBy, setSortBy] = useState(OWN_ORDER);
  const [expandedId, setExpandedId] = useState(null);
  const [showInactive, setShowInactive] = useState(false);
  const [form, setForm] = useState(null); // { billYear } while adding or editing
  const [removing, setRemoving] = useState(null); // bill in a year
  const [groupForm, setGroupForm] = useState(null); // { group } while adding or editing
  const [recoloring, setRecoloring] = useState(null); // { item, onSave } while choosing a color
  const [collapsedIds, setCollapsedIds] = useState(readCollapsedIds);
  const [dragged, setDragged] = useState(null); // { type: 'bill' | 'group', id }

  const latestUserId = useRef(null);
  const latestData = useRef(null); // up to date between renders too, for dragging
  const dataBeforeDrag = useRef(null);

  const changeData = (change) => {
    latestData.current = change(latestData.current);
    setData(latestData.current);
  };

  const load = () => axios.get(getApiUrl(`/bills/${userId}`))
    .then(response => { if (latestUserId.current === userId) changeData(() => response.data.data); })
    .catch(error => notifyError(error, 'Failed to load bills'));

  useEffect(() => {
    if (!userId) return;
    latestUserId.current = userId;
    changeData(() => null);
    setExpandedId(null);
    load();
  }, [userId]);

  const changeFrequency = (next) => {
    setFrequency(next);
    localStorage.setItem(FREQUENCY_KEY, next);
  };

  /** Choosing the default goes back to following the year shown. */
  const changeCompareYear = (next) => {
    const chosen = next === defaultCompareYear ? null : next;
    setChosenCompareYear(chosen);
    localStorage.setItem(COMPARE_YEAR_KEY, chosen ?? '');
  };

  const toggleGroup = (groupId) => {
    const next = collapsedIds.includes(groupId) ? collapsedIds.filter(id => id !== groupId) : [...collapsedIds, groupId];
    setCollapsedIds(next);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
  };

  /** Send a change and show its result, by default a bill; resolves to whether it worked. */
  const save = async (request, fallbackError, { merge = mergeBill, isQuiet = false } = {}) => {
    try {
      const { data: result, message } = (await request()).data;
      // Another person may have been chosen meanwhile
      if (latestUserId.current === userId && latestData.current) changeData(prev => merge(prev, result));
      if (!isQuiet) notify(message);
      return true;
    } catch (error) {
      notifyError(error, fallbackError);
      return false;
    }
  };

  // The bill may have been dragged to another group meanwhile, so keep the one it is in
  const updateBill = (bill, changes) => save(() => axios.put(getApiUrl(`/bills/${bill.id}`), changes), 'Failed to save the bill', {
    merge: (prev, saved) => mergeBill(prev, { ...saved, group_id: prev.bills.find(b => b.id === saved.id)?.group_id ?? null }),
    isQuiet: true,
  });

  const saveForm = ({ name, color, groupId, sharedBy, annualAmount, note }) => {
    const { billYear } = form;
    if (!billYear) {
      return save(() => axios.post(getApiUrl('/bills'), {
        user_id: userId, name, color, group_id: groupId, shared_by: sharedBy, year, annual_amount: annualAmount, note,
      }), 'Failed to add the bill');
    }
    // A cost that is left alone still carries over, for example when only the sharing changed
    const isCostUnchanged = billYear.isCarriedOver && annualAmount === billYear.amount && !note;
    return save(() => axios.put(getApiUrl(`/bills/${billYear.bill.id}`), {
      name, color, group_id: groupId, shared_by: sharedBy, ...(!isCostUnchanged && { cost: { year, annual_amount: annualAmount, note } }),
    }), 'Failed to save the bill');
  };

  const removeBill = (fromYear) => {
    const { bill } = removing;
    if (fromYear !== null) {
      return save(() => axios.delete(getApiUrl(`/bills/${bill.id}`), { data: { from_year: fromYear } }), 'Failed to remove the bill');
    }
    return save(() => axios.delete(getApiUrl(`/bills/${bill.id}`)), 'Failed to remove the bill', {
      merge: (prev) => ({ ...prev, bills: prev.bills.filter(b => b.id !== bill.id) }),
    });
  };

  const forgetYear = (bill, yearToForget) =>
    save(() => axios.delete(getApiUrl(`/bills/${bill.id}/costs/${yearToForget}`)), 'Failed to clear the year');

  const updateGroup = (group, changes, options) =>
    save(() => axios.put(getApiUrl(`/bill-groups/${group.id}`), changes), 'Failed to save the group', { merge: mergeOverview, ...options });

  const saveGroupForm = ({ name, color, billIds }) => (groupForm.group
    ? updateGroup(groupForm.group, { name, color, bill_ids: billIds })
    : save(() => axios.post(getApiUrl('/bill-groups'), { user_id: userId, name, color, bill_ids: billIds }), 'Failed to add the group', { merge: mergeOverview }));

  const removeGroup = () =>
    save(() => axios.delete(getApiUrl(`/bill-groups/${groupForm.group.id}`)), 'Failed to remove the group', { merge: mergeOverview });

  // Rows move while they are dragged, as on the Budgets page. A sorted table keeps its order
  // within the groups, so there a bill can only be moved to another group.
  const isSorted = sortBy !== OWN_ORDER;

  const getDragProps = (type, item) => ({
    draggable: true,
    onDragStart: (e) => {
      dataBeforeDrag.current = latestData.current;
      createDragImage(e, () => setDragged({ type, id: item.id }), () => {}, item.name);
    },
    onDragEnd: async () => {
      setDragged(null);
      const { groups: groupsNow, bills: billsNow } = latestData.current;
      if (groupsNow === dataBeforeDrag.current.groups && billsNow === dataBeforeDrag.current.bills) return;
      try {
        await axios.put(getApiUrl(`/bills/${userId}/arrangement`), {
          group_ids: groupsNow.map(group => group.id),
          bills: billsNow.map(({ id, group_id }) => ({ id, group_id })),
        });
      } catch (error) {
        notifyError(error, 'Failed to save the order');
        load();
      }
    },
  });

  /** Move what is dragged to where it is held: next to targetBill, or to the group itself. */
  const handleDragOver = (e, group, targetBill = null, isAfter = false) => {
    if (!dragged) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragged.type === 'bill') {
      changeData(prev => {
        const moved = targetBill && !isSorted
          ? moveBillNextTo(prev.bills, dragged.id, targetBill, isAfter)
          : moveBillToGroup(prev.bills, dragged.id, group?.id ?? null);
        return moved === prev.bills ? prev : { ...prev, bills: moved };
      });
    } else if (group) {
      const rowsOfGroup = e.currentTarget.parentElement.querySelectorAll(`[data-group="${group.id}"]`);
      const { top } = rowsOfGroup[0].getBoundingClientRect();
      const { bottom } = rowsOfGroup[rowsOfGroup.length - 1].getBoundingClientRect();
      const isBelow = isInLowerHalf(e, top, bottom);
      changeData(prev => {
        const moved = moveGroupNextTo(prev.groups, dragged.id, group.id, isBelow);
        return moved === prev.groups ? prev : { ...prev, groups: moved };
      });
    }
  };

  const compareYears = getCompareYears(bills || [], year);
  const defaultCompareYear = getPreviousYear(bills || [], year);
  const compareYear = compareYears.includes(chosenCompareYear) ? chosenCompareYear : defaultCompareYear;
  const compareYearPicker = <CompareYear years={compareYears} value={compareYear} onChange={changeCompareYear} />;

  const allRows = (bills || []).map(bill => getBillYear(bill, year, compareYear));
  const hasShares = allRows.some(row => row.bill.shared_by > 1);
  const columnCount = hasShares ? 5 : 4;
  const inactiveCount = allRows.filter(row => row.isInactive).length;
  const sections = splitByGroup(allRows, groups).map(section => ({
    ...section,
    visibleRows: sortBillYears(section.rows.filter(row => showInactive || !row.isInactive), sortBy),
  }));
  const isEmpty = !groups.length && sections.every(section => !section.visibleRows.length);
  const summary = summarizeYear(allRows);
  const hasCosts = allRows.some(row => row.amount !== null);
  const per = FREQUENCIES[frequency].per;
  const othersThan = (item) => [...(bills || []), ...groups].filter(other => other !== item);
  const isDragged = (type, id) => dragged?.type === type && dragged.id === id;

  // One flat list: a row that moved to another parent would be drawn anew, which ends its drag
  const renderSection = (section) => {
    const { group, visibleRows } = section;
    const isCollapsed = group !== null && collapsedIds.includes(group.id);
    const hasHeading = group || (groups.length > 0 && (visibleRows.length > 0 || dragged?.type === 'bill'));
    return [
      hasHeading && (
        <GroupRow
          key={`group-${group?.id}`}
          section={section}
          frequency={frequency}
          hasShares={hasShares}
          isDragged={group !== null && isDragged('group', group.id)}
          isCollapsed={isCollapsed}
          dragProps={group && groups.length > 1 ? getDragProps('group', group) : undefined}
          onDragOver={(e) => handleDragOver(e, group)}
          onToggle={() => toggleGroup(group.id)}
          onRename={(name) => updateGroup(group, { name }, { isQuiet: true })}
          onRecolor={() => setRecoloring({ item: group, onSave: (color) => updateGroup(group, { color }, { isQuiet: true }) })}
          onEdit={() => setGroupForm({ group })}
        />
      ),
      group && !visibleRows.length && !isCollapsed && (
        <tr key={`empty-${group.id}`} className="bill-details-row bill-group-empty" data-group={group.id} onDragOver={(e) => handleDragOver(e, group)}>
          <td colSpan={columnCount} className="app-muted">Drag bills here, or choose them with Edit.</td>
        </tr>
      ),
      ...visibleRows.filter(row => !isCollapsed || isDragged('bill', row.bill.id)).map(billYear => (
        <BillRow
          key={billYear.bill.id}
          billYear={billYear}
          frequency={frequency}
          hasShares={hasShares}
          isNew={summary.change !== null && billYear.amount !== null && billYear.previousAmount === null}
          isExpanded={expandedId === billYear.bill.id}
          isDragged={isDragged('bill', billYear.bill.id)}
          dragProps={groups.length || !isSorted ? getDragProps('bill', billYear.bill) : undefined}
          onDragOver={(e, isAfter) => handleDragOver(e, group, billYear.bill, isAfter)}
          onToggle={() => setExpandedId(expandedId === billYear.bill.id ? null : billYear.bill.id)}
          onSave={updateBill}
          onRecolor={() => setRecoloring({ item: billYear.bill, onSave: (color) => updateBill(billYear.bill, { color }) })}
          onEdit={() => setForm({ billYear })}
          onRemove={() => setRemoving(billYear)}
          onForgetYear={(yearToForget) => forgetYear(billYear.bill, yearToForget)}
        />
      )),
    ];
  };

  return (
    <div className="bills-page">
      <h2 className="section-title">Bills ({year})</h2>

      <div className="bills-summary">
        <div className="main">
          <span className="label">Put aside each month</span>
          <span className="value">{formatMoney(fromAnnual(summary.total, 'monthly'))}</span>
        </div>
        <div>
          <span className="label">For the whole year</span>
          <span className="value">{formatMoney(summary.total)}</span>
          {summary.total !== summary.fullTotal && <span className="label">your share of {formatMoney(summary.fullTotal)}</span>}
        </div>
        {summary.change !== null && (
          <div>
            <span className="label">Since {compareYearPicker}, {per}</span>
            <span className="value small"><Change change={summary.change} previousAmount={summary.previousTotal} frequency={frequency} /></span>
            {summary.newCount > 0 && <span className="label">includes {summary.newCount} without a {compareYear} cost</span>}
          </div>
        )}
      </div>

      <div className="table-navigation-container bills-navigation">
        <div className="table-navigation-left">
          <button type="button" className="modern-button navigation prev" style={{ marginRight: 0 }} onClick={() => setYear(year - 1)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Prev
          </button>
          <div className="month-display">{year}</div>
          <button type="button" className="modern-button navigation next" disabled={year > currentYear} style={{ opacity: year > currentYear ? 0.7 : 1 }} onClick={() => setYear(year + 1)}>
            Next
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path d="M9 6L15 12L9 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        <div className="table-navigation-right">
          {people.length > 1 && (
            <select className="app-input" aria-label="Whose bills" value={userId || ''} onChange={(e) => setChosenUserId(Number(e.target.value))}>
              {people.map(user => <option key={user.id} value={user.id}>{user.display_name}</option>)}
            </select>
          )}
          <FrequencyToggle value={frequency} onChange={changeFrequency} />
          <button type="button" className="app-button" disabled={!bills?.length} onClick={() => setGroupForm({ group: null })}>New Group</button>
          <button type="button" className="bills-add" disabled={!bills} onClick={() => setForm({ billYear: null })}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add Bill
          </button>
        </div>
      </div>

      <HelpText isVisible={helpTextVisible}>
        Double-click a name, cost or note to edit it. Costs are entered {per}, as chosen with the Annual and Monthly buttons. Go to another
        year to update what changed; a cost you leave alone carries over. Click a colored dot to change the color of a bill.
      </HelpText>
      <HelpText isVisible={helpTextVisible}>
        For a bill you split evenly with others, such as council rates, open it, click Edit and choose who shares it. Enter the full cost: what
        to put aside, the totals and the changes only count your share. Choose the year to compare with next to "Change since".
      </HelpText>
      <HelpText isVisible={helpTextVisible}>
        Drag a bill by its name to move it, also into a group such as Utilities. Add one with New Group, or change its bills with Edit.
        Click a column title to sort within the groups, and a third time to go back to your own order.
      </HelpText>
      <HelpText isVisible={helpTextVisible && allRows.length > 0 && !hasCosts}>
        Nothing entered for {year} yet. Fill in what your bills cost then to see how they changed since.
      </HelpText>

      <div className="modern-table-container">
        <table className="bills-table">
          <thead>
            <tr>
              <SortHeader column="name" sortBy={sortBy} onSort={setSortBy} className="col-bill">Bill</SortHeader>
              <SortHeader column="amount" sortBy={sortBy} onSort={setSortBy} className="col-cost">Cost {per}</SortHeader>
              {hasShares && <SortHeader column="share" sortBy={sortBy} onSort={setSortBy} className="col-share">Your share</SortHeader>}
              <SortHeader column="change" sortBy={sortBy} onSort={setSortBy} className="col-change" after={compareYearPicker}>Change since</SortHeader>
              <th className="col-note">Notes</th>
            </tr>
          </thead>
          <tbody>
            {isEmpty ? (
              <tr className="bill-details-row">
                <td colSpan={columnCount} className="empty-state">
                  {bills ? (
                    <>
                      <h3>No bills yet</h3>
                      <p>Add what you pay for through the year, such as electricity or insurance.</p>
                    </>
                  ) : <p>Loading bills...</p>}
                </td>
              </tr>
            ) : sections.flatMap(renderSection)}
          </tbody>
          {!isEmpty && hasCosts && (
            <tfoot>
              <tr>
                <td className="col-bill">Total</td>
                <td className="col-cost"><div className="bill-cell">{formatMoney(fromAnnual(summary.fullTotal, frequency))}</div></td>
                {hasShares && <td className="col-share shared"><div className="bill-cell">{formatMoney(fromAnnual(summary.total, frequency))}</div></td>}
                <td className="col-change">
                  {summary.change !== null && <Change change={summary.change} previousAmount={summary.previousTotal} frequency={frequency} />}
                </td>
                <td className="col-note" />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {inactiveCount > 0 && (
        <div className="bills-inactive">
          <button type="button" className="app-button" aria-pressed={showInactive} onClick={() => setShowInactive(!showInactive)}>
            {showInactive ? 'Hide' : 'Show'} {inactiveCount} bill{inactiveCount === 1 ? '' : 's'} you no longer pay
          </button>
        </div>
      )}

      {bills?.length > 0 && (
        <HelpText isVisible={helpTextVisible}>
          Point at the chart for the cost, change and note of a bill. Choose bills or groups above it to compare only those. A dashed line adds
          several bills together, and a hollow dot is a cost that was carried over.
        </HelpText>
      )}
      {bills?.length > 0 && <BillsChart bills={bills} groups={groups} frequency={frequency} />}

      {form && (
        <BillFormModal
          billYear={form.billYear}
          groups={groups}
          others={othersThan(form.billYear?.bill)}
          year={year}
          initialFrequency={frequency}
          peopleCount={people.length}
          onSave={saveForm}
          onClose={() => setForm(null)}
        />
      )}
      {groupForm && (
        <BillGroupModal
          group={groupForm.group}
          groups={groups}
          others={othersThan(groupForm.group)}
          billYears={allRows}
          onSave={saveGroupForm}
          onRemove={removeGroup}
          onClose={() => setGroupForm(null)}
        />
      )}
      {recoloring && (
        <BillColorModal item={recoloring.item} others={othersThan(recoloring.item)} onSave={recoloring.onSave} onClose={() => setRecoloring(null)} />
      )}
      {removing && (
        <RemoveBillModal billYear={removing} onRemove={removeBill} onClose={() => setRemoving(null)} />
      )}
    </div>
  );
};

export default Bills;
