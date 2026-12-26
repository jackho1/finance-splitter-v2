import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { getApiUrl } from '../utils/apiUtils';
import { formatMoney } from '../utils/money';
import { notify, notifyError } from '../utils/notify';
import { formatDateRange } from '../utils/reconciliations';
import { Modal } from './Modal';

/**
 * Past reconciliations with their date ranges and shares.
 * @param {Function} onView - Called with a reconciliation to show its date range in the table
 * @param {Function} onUndone - Called with the ids of transactions that are unpaid again
 */
export const ReconciliationHistoryModal = ({ onView, onUndone, onClose }) => {
  const [reconciliations, setReconciliations] = useState(null);
  const [confirmingId, setConfirmingId] = useState(null);

  useEffect(() => {
    axios.get(getApiUrl('/reconciliations'))
      .then(response => setReconciliations(response.data.data))
      .catch(error => notifyError(error, 'Failed to load reconciliations'));
  }, []);

  const handleUndo = async (id) => {
    try {
      const response = await axios.delete(getApiUrl(`/reconciliations/${id}`));
      setReconciliations(prev => prev.filter(r => r.id !== id));
      onUndone(response.data.data.unmarked_ids);
      notify(response.data.message);
    } catch (error) {
      notifyError(error, 'Failed to undo the reconciliation');
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <Modal title="Reconciliations" onClose={onClose}>
      {!reconciliations && <p className="app-muted">Loading...</p>}
      {reconciliations?.length === 0 && (
        <p className="app-muted">
          Nothing here yet. Filter the transactions you want to pay off and choose &quot;Mark as Paid Off&quot; to save one.
        </p>
      )}
      <ul className="app-list">
        {reconciliations?.map(reconciliation => (
          <li key={reconciliation.id}>
            <div className="app-row spread">
              <div>
                <strong>{formatDateRange(reconciliation.start_date, reconciliation.end_date)} {reconciliation.end_date.slice(0, 4)}</strong>
                <div className="app-muted">
                  Reconciled {new Date(reconciliation.created_at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                  {` · ${reconciliation.transaction_count} transaction${reconciliation.transaction_count === 1 ? '' : 's'}`}
                  {reconciliation.note && ` · ${reconciliation.note}`}
                </div>
                <div>
                  {reconciliation.shares.map(share => (
                    <span key={share.user_id} style={{ marginRight: '16px' }}>
                      {share.display_name}: <strong>{formatMoney(share.amount)}</strong>
                      {share.settled_at && <span className="app-muted"> ✓ {share.personal_transaction_id ? 'split' : 'done'}</span>}
                    </span>
                  ))}
                </div>
              </div>
              <div className="app-row">
                <button type="button" className="app-button" onClick={() => onView(reconciliation)}>View</button>
                <button type="button" className="app-button danger" onClick={() => setConfirmingId(reconciliation.id)}>Undo</button>
              </div>
            </div>
            {confirmingId === reconciliation.id && (
              <div className="app-warning app-row spread" style={{ marginTop: '8px' }}>
                <span>Delete this record and mark its transactions as unpaid again?</span>
                <span className="app-row">
                  <button type="button" className="app-button danger" onClick={() => handleUndo(reconciliation.id)}>Yes, undo</button>
                  <button type="button" className="app-button" onClick={() => setConfirmingId(null)}>Keep</button>
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
};

export default ReconciliationHistoryModal;
