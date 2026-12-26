import React, { useState } from 'react';
import { getBillColor, suggestBillColor } from '../utils/billColors';
import { BillColorPicker } from './BillColorPicker';
import { Modal } from './Modal';

/**
 * Form to add a group of bills, or change its name and which bills are in it.
 * @param {Object|null} group - { id, name }, or null for a new group
 * @param {Array} others - The other bills and groups, to choose a color that differs
 * @param {Array} billYears - The bills to choose from (see getBillYear)
 * @param {Function} onSave - Called with { name, color, billIds }; resolves to whether it worked
 * @param {Function} onRemove - Removes the group but keeps its bills; resolves to whether it worked
 */
export const BillGroupModal = ({ group, groups, others, billYears, onSave, onRemove, onClose }) => {
  const [name, setName] = useState(group?.name || '');
  const [color, setColor] = useState(() => (group ? getBillColor(group) : suggestBillColor(others)));
  const [billIds, setBillIds] = useState(() => (group ? billYears.filter(row => row.bill.group_id === group.id).map(row => row.bill.id) : []));
  const [isSaving, setIsSaving] = useState(false);

  const submit = async (action) => {
    setIsSaving(true);
    if (await action()) onClose();
    else setIsSaving(false);
  };

  const footer = (
    <>
      {group && (
        <button type="button" className="app-button danger" style={{ marginRight: 'auto' }} title="Its bills stay in your list" disabled={isSaving} onClick={() => submit(onRemove)}>
          Remove group
        </button>
      )}
      <button type="button" className="app-button" onClick={onClose}>Cancel</button>
      <button type="submit" form="bill-group-form" className="app-button primary" disabled={isSaving || !name.trim()}>
        {isSaving ? 'Saving...' : group ? 'Save' : 'Add group'}
      </button>
    </>
  );

  return (
    <Modal title={group ? `Edit ${group.name}` : 'New Group'} onClose={onClose} footer={footer} width={480}>
      <form
        id="bill-group-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit(() => onSave({ name: name.trim(), color, billIds }));
        }}
      >
        <label className="app-field">
          Group
          <input className="app-input" required maxLength={100} placeholder="e.g. Utilities" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="app-field" style={{ marginTop: '14px' }}>
          Color
          <BillColorPicker value={color} others={others} onChange={setColor} />
        </div>
        <fieldset className="bill-group-choices">
          <legend className="app-muted">Bills in this group</legend>
          {billYears.filter(row => !row.isInactive).map(({ bill }) => {
            const otherGroup = groups.find(g => g.id === bill.group_id && g.id !== group?.id);
            return (
              <label key={bill.id}>
                <input
                  type="checkbox"
                  checked={billIds.includes(bill.id)}
                  onChange={(e) => setBillIds(e.target.checked ? [...billIds, bill.id] : billIds.filter(id => id !== bill.id))}
                />
                <span>{bill.name}{otherGroup && <span className="app-muted"> (now in {otherGroup.name})</span>}</span>
              </label>
            );
          })}
        </fieldset>
      </form>
    </Modal>
  );
};

export default BillGroupModal;
