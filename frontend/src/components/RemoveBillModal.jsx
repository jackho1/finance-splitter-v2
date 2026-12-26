import React, { useState } from 'react';
import { Modal } from './Modal';

/**
 * Removes a bill: stop it from a year on (its history stays), or delete it completely.
 * @param {Object} billYear - The bill in the year shown (see getBillYear)
 * @param {Function} onRemove - Called with the year to stop from, or null to delete; resolves to whether it worked
 */
export const RemoveBillModal = ({ billYear: { bill, year, amount }, onRemove, onClose }) => {
  const hasEarlierCosts = bill.costs.some(cost => cost.year < year);
  const hasLaterCosts = bill.costs.some(cost => cost.year > year);
  const canStop = hasEarlierCosts && (amount !== 0 || hasLaterCosts);
  const [shouldStop, setShouldStop] = useState(canStop);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    if (await onRemove(shouldStop ? year : null)) onClose();
    else setIsSaving(false);
  };

  const footer = (
    <>
      <button type="button" className="app-button" onClick={onClose}>Cancel</button>
      <button type="submit" form="remove-bill-form" className="app-button danger" disabled={isSaving}>
        {shouldStop ? `Stop from ${year}` : 'Delete'}
      </button>
    </>
  );

  return (
    <Modal title={`Remove ${bill.name}`} onClose={onClose} footer={footer} width={480}>
      <form id="remove-bill-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {canStop ? (
          <>
            <label style={{ display: 'flex', gap: '8px', cursor: 'pointer' }}>
              <input type="radio" name="remove" checked={shouldStop} onChange={() => setShouldStop(true)} />
              <span>
                <strong>I no longer pay for this</strong> (recommended)
                <span className="app-muted" style={{ display: 'block' }}>
                  It costs $0 from {year} on{hasLaterCosts && ', replacing the later years you entered'}. Earlier years stay in the chart.
                </span>
              </span>
            </label>
            <label style={{ display: 'flex', gap: '8px', cursor: 'pointer' }}>
              <input type="radio" name="remove" checked={!shouldStop} onChange={() => setShouldStop(false)} />
              <span>
                <strong>Delete it completely</strong>
                <span className="app-muted" style={{ display: 'block' }}>
                  Removes its costs and notes for every year. This cannot be undone.
                </span>
              </span>
            </label>
          </>
        ) : (
          <p style={{ margin: 0 }}>
            This deletes {bill.name} with its costs and notes for every year. This cannot be undone.
          </p>
        )}
      </form>
    </Modal>
  );
};

export default RemoveBillModal;
