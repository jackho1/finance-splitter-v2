import React, { useEffect, useRef, useState } from 'react';
import { BILL_COLORS, getBillColor } from '../utils/billColors';
import { Modal } from './Modal';

/**
 * Choice of the default colors or any other.
 * @param {string} value - Hex color
 * @param {Function} onChange - Called with the chosen color, for a custom one when its picker closes
 * @param {Array} others - The other bills and groups, to tell which colors they have
 */
export const BillColorPicker = ({ value, onChange, others }) => {
  const [customColor, setCustomColor] = useState(value);
  const customRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => setCustomColor(value), [value]);
  useEffect(() => {
    // React's onChange fires for every color passed while dragging in the picker
    const input = customRef.current;
    const handleChange = () => onChangeRef.current(input.value);
    input.addEventListener('change', handleChange);
    return () => input.removeEventListener('change', handleChange);
  }, []);

  const isCustom = !BILL_COLORS.some(color => color.value === value);
  return (
    <div className="bill-swatches" role="group" aria-label="Color">
      {BILL_COLORS.map(({ name, value: color }) => {
        const usedBy = others.filter(item => getBillColor(item) === color).map(item => item.name).join(', ');
        const label = usedBy ? `${name}, used by ${usedBy}` : name;
        return (
          <button
            key={color}
            type="button"
            className="bill-swatch"
            style={{ backgroundColor: color }}
            aria-label={label}
            title={label}
            aria-pressed={color === value}
            onClick={() => onChange(color)}
          />
        );
      })}
      <label className={`bill-swatch-custom ${isCustom ? 'chosen' : ''}`}>
        <input ref={customRef} type="color" value={customColor} onChange={(e) => setCustomColor(e.target.value)} />
        Custom
      </label>
    </div>
  );
};

/** Dialog that changes the color of a bill or group as soon as one is chosen. */
export const BillColorModal = ({ item, others, onSave, onClose }) => (
  <Modal title={`Color of ${item.name}`} onClose={onClose} width={420}>
    <BillColorPicker value={getBillColor(item)} others={others} onChange={async (color) => { if (await onSave(color)) onClose(); }} />
  </Modal>
);

export default BillColorPicker;
