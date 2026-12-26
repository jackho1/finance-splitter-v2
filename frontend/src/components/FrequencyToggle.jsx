import React from 'react';
import { FREQUENCIES } from '../utils/bills';

/** Switches amounts between per year and per month. */
export const FrequencyToggle = ({ value, onChange }) => (
  <div className="frequency-toggle" role="group" aria-label="Show amounts">
    {Object.entries(FREQUENCIES).map(([frequency, { label }]) => (
      <button key={frequency} type="button" aria-pressed={value === frequency} onClick={() => onChange(frequency)}>
        {label}
      </button>
    ))}
  </div>
);

export default FrequencyToggle;
