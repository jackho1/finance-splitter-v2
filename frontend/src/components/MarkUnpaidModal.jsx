import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { getApiUrl } from '../utils/apiUtils';
import { notify, notifyError } from '../utils/notify';
import { findAffectedReconciliations, formatDateRange } from '../utils/reconciliations';
import { Modal } from './Modal';

const countTransactions = (count) => `${count} transaction${count === 1 ? '' : 's'}`;

/**
 * Confirms marking transactions as unpaid, and shows which reconciliations that undoes.
 * @param {Array} transactions - The transactions currently shown; unpaid ones are left alone
 * @param {Function} onMarked - Called with the ids that are unpaid again
 */
export const MarkUnpaidModal = ({ transactions, onMarked, onClose }) => {
  const [reconciliations, setReconciliations] = useState([]);
  const [isSaving, setIsSaving] = useState(false);

  const ids = transactions.filter(t => t.mark).map(t => t.id);
  const affected = findAffectedReconciliations(reconciliations, ids);

  useEffect(() => {
    axios.get(getApiUrl('/reconciliations'))
      .then(response => setReconciliations(response.data.data))
      .catch(error => notifyError(error, 'Failed to load reconciliations'));
  }, []);

  const handleConfirm = async () => {
    setIsSaving(true);
    try {
      const response = await axios.put(getApiUrl('/transactions/bulk-update-mark'), { mark_value: false, transaction_ids: ids });
      notify(`Marked ${countTransactions(response.data.updated_count)} as unpaid`);
      onMarked(ids);
      onClose();
    } catch (error) {
      notifyError(error, 'Failed to mark the transactions as unpaid. Please try again.');
      setIsSaving(false);
    }
  };

  const footer = (
    <>
      <button type="button" className="app-button" onClick={onClose}>Cancel</button>
      <button type="button" className="app-button danger" disabled={isSaving} onClick={handleConfirm}>
        {isSaving ? 'Saving...' : `Mark ${ids.length} as unpaid`}
      </button>
    </>
  );

  return (
    <Modal title="Mark as Unpaid" onClose={onClose} footer={footer} width={480}>
      <p style={{ margin: 0 }}>
        {ids.length === transactions.length
          ? `All ${countTransactions(ids.length)} shown will be marked as unpaid.`
          : `${ids.length} of the ${countTransactions(transactions.length)} shown ${ids.length === 1 ? 'is' : 'are'} marked as paid and will be marked as unpaid.`}
      </p>
      {affected.length > 0 && (
        <div className="app-warning" style={{ marginTop: '12px' }}>
          This also changes your saved reconciliations:
          <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
            {affected.map(({ reconciliation, count }) => (
              <li key={reconciliation.id}>
                <strong>{formatDateRange(reconciliation.start_date, reconciliation.end_date)}</strong>
                {count === reconciliation.transaction_count
                  ? ' is deleted'
                  : ` loses ${count} of its ${countTransactions(reconciliation.transaction_count)}`}
                {reconciliation.shares.some(share => share.personal_transaction_id) && '. Its payment was already split, and that split stays'}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
};

export default MarkUnpaidModal;
