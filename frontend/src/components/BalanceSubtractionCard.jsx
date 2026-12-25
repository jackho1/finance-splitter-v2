import React, { useEffect, useState } from 'react';

const formatAmount = (amount) =>
  amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const buttonStyle = {
  padding: '4px 10px',
  borderRadius: '6px',
  fontSize: '13px',
  fontWeight: '500'
};

/**
 * Personal Settings section for the amount taken off the closing balance.
 * @param {number} amount - Amount currently in effect
 * @param {number} defaultAmount - SUBTRACTION value from the backend's .env
 * @param {boolean} isDefault - Whether the .env value is in effect
 * @param {Function} onSave - Called with the new amount, or null to go back to .env
 */
export const BalanceSubtractionCard = ({ amount, defaultAmount, isDefault, onSave }) => {
  const [draft, setDraft] = useState(String(amount));
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => setDraft(String(amount)), [amount]);

  const draftAmount = parseFloat(draft);
  const canSave = !isSaving && Number.isFinite(draftAmount) && draftAmount !== amount;

  const save = async (value) => {
    setIsSaving(true);
    await onSave(value);
    setIsSaving(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (canSave) save(draftAmount);
  };

  return (
    <div style={{ marginBottom: '16px' }}>
      <h3 style={{
        margin: '0 0 8px 0',
        color: 'var(--color-text)',
        fontSize: '16px',
        fontWeight: '500'
      }}>
        Balance Subtraction
      </h3>

      <div style={{
        padding: '12px',
        backgroundColor: 'var(--color-backgroundTertiary)',
        borderRadius: '8px',
        border: '1px solid var(--color-border)'
      }}>
        <div style={{
          fontSize: '13px',
          color: 'var(--color-textSecondary)',
          lineHeight: '1.3',
          marginBottom: '8px'
        }}>
          Taken off your latest closing balance before it is compared with your bucket total.
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <label htmlFor="balance-subtraction" style={{ fontSize: '13px', color: 'var(--color-text)', fontWeight: '500' }}>
            Amount ($)
          </label>
          <input
            id="balance-subtraction"
            type="number"
            step="0.01"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            style={{
              width: '120px',
              padding: '4px 8px',
              borderRadius: '4px',
              border: '1px solid var(--color-border)',
              fontSize: '13px',
              textAlign: 'right',
              boxSizing: 'border-box',
              backgroundColor: 'var(--color-backgroundSecondary)',
              color: 'var(--color-text)'
            }}
          />
          <button
            type="submit"
            disabled={!canSave}
            style={{
              ...buttonStyle,
              backgroundColor: 'var(--color-buttonPrimary)',
              color: 'var(--color-buttonPrimaryText)',
              border: '1px solid transparent',
              cursor: canSave ? 'pointer' : 'not-allowed',
              opacity: canSave ? 1 : 0.5
            }}
          >
            {isSaving ? 'Saving...' : 'Save'}
          </button>
          {!isDefault && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => save(null)}
              style={{
                ...buttonStyle,
                backgroundColor: 'var(--color-buttonSecondary)',
                color: 'var(--color-buttonSecondaryText)',
                border: '1px solid var(--color-buttonSecondaryBorder)',
                cursor: isSaving ? 'not-allowed' : 'pointer'
              }}
            >
              Reset to default
            </button>
          )}
        </form>

        <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--color-textSecondary)' }}>
          {isDefault
            ? 'Using the default from the server .env file.'
            : `Overriding the server .env default of ${formatAmount(defaultAmount)}.`}
        </div>
      </div>
    </div>
  );
};

export default BalanceSubtractionCard;
