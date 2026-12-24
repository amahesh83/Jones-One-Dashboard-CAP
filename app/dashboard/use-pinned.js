import { useState } from 'react';
import { PINNED_REPORTS_KEY, savePinnedIds } from './favourites.js';

function read() {
  try {
    const raw = JSON.parse(globalThis.localStorage.getItem(PINNED_REPORTS_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

// The star in a report's header: whether this report is a favourite, and a way to change that (AUD-51).
export function usePinned(id) {
  const [pinned, setPinned] = useState(() => read().includes(id));
  function toggle() {
    const next = !pinned;
    const list = read().filter((item) => item !== id);
    savePinnedIds(globalThis.localStorage, next ? [id, ...list] : list);
    setPinned(next);
  }
  return [pinned, toggle];
}
