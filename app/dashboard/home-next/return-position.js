// The position the new Home had when the reader opened a report: scroll position, "show all" and sort.
// Kept in page memory only, like the old Home's saveHomeReturnContext; a page reload forgets it.

let current = null;
let saved = null;

export function homeReturnKey(view, eur = false) {
  return [view?.companies ?? '', view?.from ?? '', view?.to ?? '', view?.currency ?? '', eur ? 'eur' : 'company'].join('|');
}

// Called whenever the state that should come back changes.
export function noteHomeState({ key, showAll, sort }) {
  current = { key, showAll: Boolean(showAll), sort: typeof sort === 'string' ? sort : 'invoiced' };
}

// Called just before leaving Home for a report. Reads the current scroll position here, not at the click target.
export function rememberHomeReport() {
  if (!current) return;
  let scrollY = 0;
  try {
    scrollY = typeof globalThis.scrollY === 'number' && Number.isFinite(globalThis.scrollY) ? globalThis.scrollY : 0;
  } catch {
    scrollY = 0;
  }
  saved = { key: current.key, scrollY, showAll: current.showAll, sort: current.sort };
}

// One return context is used once, and only for the same company, period and currency choice.
export function takeHomeReturn(key) {
  if (!saved || saved.key !== key) return null;
  const value = { ...saved };
  saved = null;
  return value;
}

export function resetHomeReturnMemory() {
  current = null;
  saved = null;
}
