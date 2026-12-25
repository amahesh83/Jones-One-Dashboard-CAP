// Accessible native select for choosing how already-loaded rows are displayed.
// Options carry { field, direction, label } and the select value encodes
// `${field}:${direction}`. The control only emits the chosen field and direction; the
// parent applies the pure sort helper and never changes the underlying amounts or counts.
const STYLES = `
.sort-control { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: 0 0 10px; min-width: 0; }
.sort-control label { color: var(--muted); font-size: 12px; font-weight: 700; line-height: 1.4; }
.sort-control select { min-height: 30px; max-width: 100%; padding: 3px 8px; border: 1px solid var(--line-strong, var(--border)); border-radius: 7px; background: var(--surface, var(--panel)); color: var(--text); font: inherit; font-size: 12px; cursor: pointer; }
.sort-control select:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
`;

export default function SortByControl({
  idPrefix,
  label = 'Sort by',
  options = [],
  value,
  onChange,
  className = '',
}) {
  const selectId = `${idPrefix || 'sort'}-select`;
  const optionList = Array.isArray(options) ? options : [];
  const optionKey = (option) => `${option.field}:${option.direction === 'desc' ? 'desc' : 'asc'}`;
  const valueKey = value && typeof value.field === 'string' ? optionKey(value) : '';
  const selectedKey = optionList.some((option) => optionKey(option) === valueKey)
    ? valueKey
    : (optionList[0] ? optionKey(optionList[0]) : '');
  return (
    <div className={`sort-control${className ? ` ${className}` : ''}`}>
      <style>{STYLES}</style>
      <label htmlFor={selectId}>{label}</label>
      <select
        id={selectId}
        value={selectedKey}
        onChange={(event) => {
          const option = optionList.find((candidate) => optionKey(candidate) === event.target.value);
          if (option) onChange?.({ field: option.field, direction: option.direction === 'desc' ? 'desc' : 'asc' });
        }}
      >
        {optionList.map((option) => {
          const key = optionKey(option);
          return <option key={key} value={key}>{option.label}</option>;
        })}
      </select>
    </div>
  );
}
