// Accessible native select for choosing a report table's visible sort order.
// Values are encoded as `${field}:${direction}`; pages parse them with an
// allow-list before sorting or building a server $orderby clause.
import { sortValue } from './custom-sort.js';

const styles = `
.custom-sort-control { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 7px; max-width: 100%; margin: 0 0 10px; color: var(--muted); font-size: 11px; line-height: 1.4; }
.custom-sort-control label { color: var(--text-muted-strong, var(--muted)); font-weight: 650; }
.custom-sort-control select { min-height: 32px; max-width: 100%; padding: 0 28px 0 9px; border: 1px solid var(--border2, var(--line-strong, var(--border))); border-radius: 7px; background: var(--panel, var(--surface)); color: var(--text); font: inherit; font-size: 11px; cursor: pointer; }
.custom-sort-control select:hover { border-color: var(--accent); }
.custom-sort-control select:focus-visible { outline: 3px solid var(--accent2, var(--accent)); outline-offset: 2px; }
`;

export default function SortByControl({ idPrefix, label = 'Sort by', value, onChange, options = [] }) {
  const list = Array.isArray(options) ? options : [];
  const id = `${idPrefix}-sort`;
  const choices = list.map((option) => ({
    key: sortValue(option.field, option.direction),
    value: sortValue(option.field, option.direction),
    label: option.label ?? sortValue(option.field, option.direction),
  }));
  const selected = choices.some((choice) => choice.value === value) ? value : (choices[0]?.value ?? '');
  return (
    <div className="custom-sort-control">
      <style>{styles}</style>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={selected}
        onChange={(event) => onChange?.(event.target.value)}
        disabled={choices.length === 0}
      >
        {choices.map((choice) => (
          <option key={choice.key} value={choice.value}>{choice.label}</option>
        ))}
      </select>
    </div>
  );
}
