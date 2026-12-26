import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { getApiUrl } from '../utils/apiUtils';
import { formatMoney } from '../utils/money';
import { notify, notifyError } from '../utils/notify';
import { Modal } from './Modal';

const countTransactions = (count) => `${count} transaction${count === 1 ? '' : 's'}`;

/** Choices for deleting one bucket: archive it (default) or merge it into another. */
const DeleteBucketForm = ({ bucket, targets, isSaving, onDelete, onCancel }) => {
  const [strategy, setStrategy] = useState('archive');
  const [targetId, setTargetId] = useState('');
  const formRef = useRef(null);
  useEffect(() => formRef.current.scrollIntoView?.({ block: 'nearest' }), []);
  const isEmpty = bucket.transaction_count === 0;
  const hasBalance = Math.abs(bucket.balance) >= 0.01;
  const needsTarget = !isEmpty && (strategy === 'merge' || hasBalance);

  const targetPicker = (
    <select
      className="app-input"
      aria-label="Move to bucket"
      value={targetId}
      onChange={(e) => setTargetId(e.target.value)}
    >
      <option value="">Choose a bucket...</option>
      {targets.map(target => <option key={target.id} value={target.id}>{target.category}</option>)}
    </select>
  );

  const handleSubmit = (e) => {
    e.preventDefault();
    onDelete({ strategy, target_id: needsTarget ? Number(targetId) : null });
  };

  return (
    <form ref={formRef} className="app-panel" style={{ marginTop: '8px' }} onSubmit={handleSubmit}>
      {isEmpty ? (
        <p style={{ margin: '0 0 12px' }}>This bucket is empty, so it will be deleted for good.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '12px' }}>
          <label style={{ display: 'flex', gap: '8px', cursor: 'pointer' }}>
            <input type="radio" name="strategy" checked={strategy === 'archive'} onChange={() => setStrategy('archive')} />
            <span>
              <strong>Archive</strong> (recommended)
              <span className="app-muted" style={{ display: 'block' }}>
                Its {countTransactions(bucket.transaction_count)} stay in this bucket as history.
                {hasBalance && ` The remaining ${formatMoney(bucket.balance)} is moved with a transfer, so your totals still add up.`}
              </span>
            </span>
          </label>
          {strategy === 'archive' && hasBalance && (
            <div className="app-row" style={{ marginLeft: '26px' }}>
              <span>Move {formatMoney(bucket.balance)} to</span>{targetPicker}
            </div>
          )}

          <label style={{ display: 'flex', gap: '8px', cursor: 'pointer' }}>
            <input type="radio" name="strategy" checked={strategy === 'merge'} onChange={() => setStrategy('merge')} />
            <span>
              <strong>Merge into another bucket</strong>
              <span className="app-muted" style={{ display: 'block' }}>
                Recategorises all its transactions, for example when two buckets turned out to be the same thing.
                Restoring this bucket later brings them back.
              </span>
            </span>
          </label>
          {strategy === 'merge' && (
            <div className="app-row" style={{ marginLeft: '26px' }}>
              <span>Move all transactions to</span>{targetPicker}
            </div>
          )}
        </div>
      )}
      <div className="app-row">
        <button type="submit" className="app-button danger" disabled={isSaving || (needsTarget && !targetId)}>
          {isEmpty ? 'Delete' : strategy === 'merge' ? 'Merge and archive' : 'Archive'}
        </button>
        <button type="button" className="app-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
};

/**
 * Create, delete, archive and restore savings buckets.
 * @param {'personal'|'offset'} account
 * @param {Object} extraUses - Uses the backend does not know about: { [bucket name]: description }
 * @param {Function} onChanged - Called after every change, so the page can reload
 */
export const ManageBucketsModal = ({ account, extraUses = {}, onChanged, onClose }) => {
  const [buckets, setBuckets] = useState(null);
  const [newName, setNewName] = useState('');
  const [deletingId, setDeletingId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadBuckets = async () => {
    try {
      const response = await axios.get(getApiUrl(`/buckets/${account}`));
      setBuckets(response.data.data);
    } catch (error) {
      notifyError(error, 'Failed to load buckets');
    }
  };

  useEffect(() => { loadBuckets(); }, [account]);

  /** Send a change; returns whether it worked. */
  const save = async (request, fallbackError) => {
    setIsSaving(true);
    try {
      const response = await request();
      notify(response.data.message);
      await Promise.all([loadBuckets(), onChanged()]);
      return true;
    } catch (error) {
      notifyError(error, fallbackError);
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (await save(() => axios.post(getApiUrl(`/buckets/${account}`), { name: newName }), 'Failed to create the bucket')) {
      setNewName('');
    }
  };

  const handleDelete = async (bucket, options) => {
    const request = () => axios.delete(getApiUrl(`/buckets/${account}/${bucket.id}`), { data: options });
    if (await save(request, 'Failed to delete the bucket')) setDeletingId(null);
  };

  const handleRestore = (bucket) =>
    save(() => axios.post(getApiUrl(`/buckets/${account}/${bucket.id}/restore`)), 'Failed to restore the bucket');

  const active = buckets?.filter(bucket => !bucket.archived_at) || [];
  const archived = buckets?.filter(bucket => bucket.archived_at) || [];

  return (
    <Modal title="Manage Buckets" onClose={onClose}>
      <form className="app-row" onSubmit={handleCreate} style={{ marginBottom: '16px' }}>
        <input
          className="app-input"
          style={{ flex: 1 }}
          placeholder="New bucket name"
          aria-label="New bucket name"
          maxLength={100}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button type="submit" className="app-button primary" disabled={isSaving || !newName.trim()}>Create bucket</button>
      </form>

      {!buckets && <p className="app-muted">Loading...</p>}
      <ul className="app-list">
        {active.map(bucket => {
          const uses = [...bucket.used_by, ...(extraUses[bucket.category] ? [extraUses[bucket.category]] : [])];
          return (
            <li key={bucket.id}>
              <div className="app-row spread">
                <div>
                  <strong>{bucket.category}</strong>
                  <div className="app-muted">
                    {formatMoney(bucket.balance)} · {countTransactions(bucket.transaction_count)}
                    {uses.length > 0 && <> · Used by {uses.join(', ')}</>}
                  </div>
                </div>
                <button
                  type="button"
                  className="app-button danger"
                  aria-label={`Delete ${bucket.category}`}
                  disabled={isSaving || uses.length > 0}
                  title={uses.length > 0 ? 'Change what uses this bucket first' : undefined}
                  onClick={() => setDeletingId(deletingId === bucket.id ? null : bucket.id)}
                >
                  Delete
                </button>
              </div>
              {deletingId === bucket.id && (
                <DeleteBucketForm
                  bucket={bucket}
                  targets={active.filter(target => target.id !== bucket.id)}
                  isSaving={isSaving}
                  onDelete={(options) => handleDelete(bucket, options)}
                  onCancel={() => setDeletingId(null)}
                />
              )}
            </li>
          );
        })}
      </ul>

      {archived.length > 0 && (
        <>
          <h3 style={{ marginTop: '20px' }}>Archived</h3>
          <p className="app-muted" style={{ margin: '0 0 4px' }}>
            Hidden from the bucket cards and pickers. Use the Category filter in the table to see their transactions.
          </p>
          <ul className="app-list">
            {archived.map(bucket => (
              <li key={bucket.id} className="app-row spread">
                <div>
                  <strong>{bucket.category}</strong>
                  <div className="app-muted">
                    Archived {new Date(bucket.archived_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    {bucket.last_action === 'merged'
                      ? ` · Merged into ${bucket.last_target}`
                      : ` · ${countTransactions(bucket.transaction_count)}${bucket.last_target ? ` · Balance moved to ${bucket.last_target}` : ''}`}
                  </div>
                </div>
                <button
                  type="button"
                  className="app-button"
                  aria-label={`Restore ${bucket.category}`}
                  disabled={isSaving}
                  onClick={() => handleRestore(bucket)}
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
};

export default ManageBucketsModal;
