import React, { useState } from 'react';
import axios from 'axios';
import { getApiUrl } from '../utils/apiUtils';
import { toLocalDateString } from '../utils/dates';
import { formatMoney } from '../utils/money';
import { notify, notifyError } from '../utils/notify';
import { Modal } from './Modal';

/** The filtered range, with open ends filled in from the transactions. */
const getDefaultRange = (transactions, { startDate, endDate }) => {
  const dates = transactions.map(t => toLocalDateString(t.date)).sort();
  return {
    startDate: startDate || dates[0],
    endDate: endDate || (startDate ? toLocalDateString() : dates[dates.length - 1]),
  };
};

/**
 * Confirms marking transactions as paid, and saves the date range, the transactions and
 * everyone's share so the payment can be split on the Personal page later.
 * @param {Array} transactions - The transactions currently shown
 * @param {Function} getTotals - Transactions -> { [display name]: amount }
 * @param {Function} hasShares - Whether a transaction is assigned to anyone
 * @param {Function} onReconciled - Called with the paid transaction ids
 */
export const ReconcileModal = ({ transactions, dateFilter, getTotals, hasShares, onReconciled, onClose }) => {
  const paidCount = transactions.filter(t => t.mark).length;
  // Paid transactions were settled earlier. If all are paid, this records a past reconciliation.
  const [includePaid, setIncludePaid] = useState(paidCount === transactions.length);
  const [range, setRange] = useState(() => getDefaultRange(transactions, dateFilter));
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const included = includePaid ? transactions : transactions.filter(t => !t.mark);
  const unlabelledCount = included.filter(t => !hasShares(t)).length;
  const isRangeValid = range.startDate && range.endDate && range.startDate <= range.endDate;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const ids = included.map(t => t.id);
      const response = await axios.post(getApiUrl('/reconciliations'), {
        transaction_ids: ids, start_date: range.startDate, end_date: range.endDate, note,
      });
      notify(`${response.data.message}. The date range is saved for your Personal page.`);
      onReconciled(ids);
      onClose();
    } catch (error) {
      notifyError(error, 'Failed to save the reconciliation. Please try again.');
      setIsSaving(false);
    }
  };

  const footer = (
    <>
      <button type="button" className="app-button" onClick={onClose}>Cancel</button>
      <button type="submit" form="reconcile-form" className="app-button primary" disabled={isSaving || !included.length || !isRangeValid}>
        {isSaving ? 'Saving...' : `Mark ${included.length} as paid off`}
      </button>
    </>
  );

  return (
    <Modal title="Reconcile Transactions" onClose={onClose} footer={footer} width={480}>
      <form id="reconcile-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div className="app-row">
          <label className="app-field">
            From
            <input
              type="date" className="app-input" value={range.startDate} max={range.endDate} required
              onChange={(e) => setRange(prev => ({ ...prev, startDate: e.target.value }))}
            />
          </label>
          <label className="app-field">
            To
            <input
              type="date" className="app-input" value={range.endDate} min={range.startDate} required
              onChange={(e) => setRange(prev => ({ ...prev, endDate: e.target.value }))}
            />
          </label>
        </div>

        <div className="app-panel">
          <h3>To pay</h3>
          {Object.entries(getTotals(included)).map(([name, amount]) => (
            <div key={name} className="app-row spread">
              <span>{name}</span>
              <strong>{formatMoney(amount)}</strong>
            </div>
          ))}
        </div>

        {paidCount > 0 && (
          <label className="app-row" style={{ cursor: 'pointer', flexWrap: 'nowrap' }}>
            <input type="checkbox" checked={includePaid} onChange={(e) => setIncludePaid(e.target.checked)} />
            Include {paidCount} transaction{paidCount === 1 ? '' : 's'} already marked as paid
          </label>
        )}
        {unlabelledCount > 0 && (
          <div className="app-warning">
            {unlabelledCount} transaction{unlabelledCount === 1 ? ' has' : 's have'} no label, so {unlabelledCount === 1 ? 'it is' : 'they are'} not
            in anyone&apos;s amount.
          </div>
        )}

        <label className="app-field">
          Note (optional)
          <input className="app-input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
};

export default ReconcileModal;
