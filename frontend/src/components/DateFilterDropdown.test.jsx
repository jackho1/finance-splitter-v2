import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DateFilterDropdown } from './DateFilterDropdown';

const renderDropdown = (props = {}) => {
  const onApply = vi.fn();
  const onClear = vi.fn();
  render(
    <DateFilterDropdown
      isActive
      dateFilter={{ startDate: '', endDate: '' }}
      dateRange={{ min: '2025-01-01', max: '2025-12-31' }}
      onApply={onApply}
      onClear={onClear}
      {...props}
    />
  );
  return { onApply, onClear };
};

describe('DateFilterDropdown', () => {
  afterEach(cleanup);

  test('renders nothing when inactive', () => {
    renderDropdown({ isActive: false });
    expect(screen.queryByText('From:')).toBeNull();
  });

  test('only applies the dates once the form is submitted', () => {
    const { onApply } = renderDropdown();
    fireEvent.change(screen.getByLabelText('From:'), { target: { value: '2025-03-01' } });
    fireEvent.change(screen.getByLabelText('To:'), { target: { value: '2025-04-15' } });
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Apply'));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({ startDate: '2025-03-01', endDate: '2025-04-15' });
  });

  test('clear resets the fields and the page filter', () => {
    const { onClear } = renderDropdown({ dateFilter: { startDate: '2025-03-01', endDate: '' } });
    fireEvent.click(screen.getByText('Clear'));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('From:').value).toBe('');
  });
});
