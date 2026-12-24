// AUD-67: a long table is drawn in parts so the page stays responsive. Every
// loaded row stays reachable; sorting, searching and exports are unchanged.
import { useState } from 'react';

export const ROW_PART = 50;

export function useRowPart(rows, resetKey) {
  const [state, setState] = useState({ key: resetKey, page: 0 });
  // A changed selection starts again from the first part, also when it changes back.
  if (state.key !== resetKey) setState({ key: resetKey, page: 0 });
  const last = Math.max(0, Math.ceil(rows.length / ROW_PART) - 1);
  const page = Math.min(state.key === resetKey ? state.page : 0, last);
  const start = page * ROW_PART;
  return {
    rows: rows.slice(start, start + ROW_PART),
    from: start + 1,
    to: Math.min(rows.length, start + ROW_PART),
    total: rows.length,
    page,
    last,
    showPage: (next) => setState({ key: resetKey, page: next }),
    // The part that holds the row at this position, for rows just loaded.
    showRow: (index) => setState({ key: resetKey, page: Math.floor(index / ROW_PART) }),
  };
}

export function RowPartPager({ part, noun }) {
  if (part.total <= ROW_PART) return null;
  return <div className="jo-row-parts" role="group" aria-label={`${noun} table parts`}>
    <button type="button" disabled={part.page === 0} onClick={() => part.showPage(part.page - 1)}>Previous {ROW_PART}</button>
    <span role="status">{noun} {part.from} to {part.to} of {part.total} loaded</span>
    <button type="button" disabled={part.page === part.last} onClick={() => part.showPage(part.page + 1)}>Next {ROW_PART}</button>
  </div>;
}
