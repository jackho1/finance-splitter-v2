import React, { useState } from 'react';

const EMPTY = { startDate: '', endDate: '' };

const labelStyle = {
  display: 'block',
  fontSize: '12px',
  fontWeight: '500',
  color: 'var(--color-text)',
  marginBottom: '4px',
};

const inputStyle = {
  width: '100%',
  padding: '6px 8px',
  fontSize: '13px',
  border: '1px solid var(--color-inputBorder)',
  borderRadius: '4px',
  backgroundColor: 'var(--color-inputBackground)',
  color: 'var(--color-inputText)',
  boxSizing: 'border-box',
};

const buttonStyle = {
  padding: '4px 10px',
  borderRadius: '4px',
  fontSize: '12px',
  cursor: 'pointer',
};

/**
 * Edits are held in a local draft, so typing a date only re-renders this form.
 * The page (table, chart, totals) is refiltered once, on Enter or Apply.
 */
const DateFilterForm = ({ dateFilter, onApply, onClear, dateRange, width }) => {
  const [draft, setDraft] = useState(dateFilter);

  const handleSubmit = (e) => {
    e.preventDefault();
    onApply(draft);
  };

  const handleClear = () => {
    setDraft(EMPTY);
    onClear();
  };

  const renderField = (name, label) => (
    <label style={{ display: 'block', marginBottom: '12px', textAlign: 'left' }}>
      <span style={labelStyle}>{label}</span>
      <input
        type="date"
        name={name}
        value={draft[name]}
        onChange={(e) => setDraft((prev) => ({ ...prev, [name]: e.target.value }))}
        min={dateRange.min}
        max={dateRange.max}
        style={inputStyle}
      />
    </label>
  );

  return (
    // noValidate: min/max only guide the picker, dates outside them are still allowed
    <form
      noValidate
      className="filter-dropdown"
      onSubmit={handleSubmit}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        top: '100%',
        zIndex: 1000,
        background: 'var(--color-backgroundElevated)',
        border: '1px solid var(--color-border)',
        borderRadius: '6px',
        boxShadow: '0 4px 12px var(--color-shadow)',
        width,
        marginTop: '5px',
        padding: '12px',
      }}
    >
      {renderField('startDate', 'From:')}
      {renderField('endDate', 'To:')}
      <div style={{
        display: 'flex',
        justifyContent: 'flex-end',
        gap: '6px',
        paddingTop: '8px',
        borderTop: '1px solid var(--color-border)',
      }}>
        {(draft.startDate || draft.endDate) && (
          <button
            type="button"
            onClick={handleClear}
            style={{
              ...buttonStyle,
              backgroundColor: 'transparent',
              color: 'var(--color-textSecondary)',
              border: '1px solid var(--color-borderSecondary)',
            }}
          >
            Clear
          </button>
        )}
        <button
          type="submit"
          title="Apply dates (Enter)"
          style={{
            ...buttonStyle,
            backgroundColor: 'var(--color-buttonPrimary)',
            color: 'var(--color-buttonPrimaryText)',
            border: '1px solid transparent',
          }}
        >
          Apply
        </button>
      </div>
    </form>
  );
};

/** Column-header date range filter shared by the transaction tables. */
export const DateFilterDropdown = ({ isActive, width = '220px', ...props }) =>
  isActive ? <DateFilterForm width={width} {...props} /> : null;

export default DateFilterDropdown;
