import React, { useState } from 'react';
import { getBillColor, suggestBillColor } from '../utils/billColors';
import { FREQUENCIES, fromAnnual, getShare, MAX_SHARED_BY, toAnnual } from '../utils/bills';
import { formatMoney } from '../utils/money';
import { BillColorPicker } from './BillColorPicker';
import { FrequencyToggle } from './FrequencyToggle';
import { Modal } from './Modal';

const toText = (annualAmount, frequency) => (annualAmount === null ? '' : String(fromAnnual(annualAmount, frequency)));

const describeSharedBy = (count, peopleCount) => {
  if (count === 1) return 'Only me';
  return `${count} people${count === peopleCount ? ', everyone in this app' : ''}`;
};

/**
 * Form to add a bill, or change its name and what it costs in one year.
 * @param {Object|null} billYear - The bill in this year (see getBillYear), or null for a new bill
 * @param {Array} groups - [{ id, name }] the bill can be in
 * @param {Array} others - The other bills and groups, to choose a color that differs
 * @param {'annual'|'monthly'} initialFrequency
 * @param {number} peopleCount - How many people use this app, to point out that choice for who shares the bill
 * @param {Function} onSave - Called with { name, color, groupId, sharedBy, annualAmount, note }; resolves to whether it worked
 */
export const BillFormModal = ({ billYear, groups, others, year, initialFrequency, peopleCount, onSave, onClose }) => {
  const [name, setName] = useState(billYear?.bill.name || '');
  // Kept per year, so switching back and forth does not round the amount
  const [annualAmount, setAnnualAmount] = useState(billYear?.amount ?? null);
  const [frequency, setFrequency] = useState(initialFrequency);
  const [amountText, setAmountText] = useState(toText(annualAmount, initialFrequency));
  const [color, setColor] = useState(() => (billYear ? getBillColor(billYear.bill) : suggestBillColor(others)));
  const [groupId, setGroupId] = useState(billYear?.bill.group_id ?? null);
  const [sharedBy, setSharedBy] = useState(billYear?.bill.shared_by ?? 1);
  const [note, setNote] = useState(billYear?.note || '');
  const [isSaving, setIsSaving] = useState(false);

  const previousAmount = billYear?.previousAmount ?? null;
  const isValid = name.trim() && annualAmount !== null && annualAmount >= 0;

  const handleAmountChange = (e) => {
    setAmountText(e.target.value);
    const annual = toAnnual(e.target.value, frequency);
    setAnnualAmount(e.target.value === '' || Number.isNaN(parseFloat(e.target.value)) ? null : annual);
  };

  const handleFrequencyChange = (next) => {
    setFrequency(next);
    setAmountText(toText(annualAmount, next));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    if (await onSave({ name: name.trim(), color, groupId, sharedBy, annualAmount, note: note.trim() })) onClose();
    else setIsSaving(false);
  };

  const footer = (
    <>
      <button type="button" className="app-button" onClick={onClose}>Cancel</button>
      <button type="submit" form="bill-form" className="app-button primary" disabled={isSaving || !isValid}>
        {isSaving ? 'Saving...' : billYear ? 'Save' : 'Add bill'}
      </button>
    </>
  );

  return (
    <Modal title={billYear ? `Edit ${billYear.bill.name} (${year})` : `Add Bill (${year})`} onClose={onClose} footer={footer} width={480}>
      <form id="bill-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <label className="app-field">
          Bill
          <input className="app-input" required maxLength={100} placeholder="e.g. Electricity" value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        <div className="app-row" style={{ alignItems: 'flex-end' }}>
          <label className="app-field" style={{ flex: 1 }}>
            {sharedBy > 1 ? 'Full cost' : 'Cost'} in {year}, {FREQUENCIES[frequency].per} ($)
            <input type="number" min="0" step="0.01" className="app-input" required value={amountText} onChange={handleAmountChange} />
          </label>
          <FrequencyToggle value={frequency} onChange={handleFrequencyChange} />
        </div>
        <div className="app-muted">
          {isValid || annualAmount !== null
            ? `${formatMoney(fromAnnual(annualAmount, 'annual'))} per year is ${formatMoney(fromAnnual(annualAmount, 'monthly'))} per month.`
            : 'Enter the amount per year or per month; the other is worked out for you.'}
          {previousAmount !== null && ` In ${billYear.previousYear} it was ${formatMoney(fromAnnual(previousAmount, frequency))} ${FREQUENCIES[frequency].per}.`}
        </div>

        <label className="app-field">
          Paid by
          <select className="app-input" value={sharedBy} onChange={(e) => setSharedBy(Number(e.target.value))}>
            {Array.from({ length: MAX_SHARED_BY }, (_, i) => i + 1).map(count => (
              <option key={count} value={count}>{describeSharedBy(count, peopleCount)}</option>
            ))}
          </select>
        </label>
        {sharedBy > 1 && annualAmount !== null && (
          <div className="app-muted">
            Your share is {formatMoney(getShare(annualAmount, sharedBy))} per year, or {formatMoney(fromAnnual(getShare(annualAmount, sharedBy), 'monthly'))} per month.
          </div>
        )}

        <div className="app-field">
          Color
          <BillColorPicker value={color} others={others} onChange={setColor} />
        </div>

        {groups.length > 0 && (
          <label className="app-field">
            Group
            <select className="app-input" value={groupId ?? ''} onChange={(e) => setGroupId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">None</option>
              {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </label>
        )}

        <label className="app-field">
          Note for {year} (optional)
          <textarea
            className="app-input" rows={3} maxLength={500} style={{ resize: 'vertical' }}
            placeholder="Why did it change? e.g. Moved to a cheaper plan"
            value={note} onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
};

export default BillFormModal;
