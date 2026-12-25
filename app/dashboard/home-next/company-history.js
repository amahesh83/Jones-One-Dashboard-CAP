// Opening one company on the new Home, and the way back. The browser's Back button and "Back to all companies" do
// the same: bring back the companies chosen before. After a page reload nothing is remembered, so it is all of them.
// Only a number is kept in the history entry, never a company code.
import { useEffect, useRef } from 'react';

const { window } = globalThis;

const chosenAt = new Map();
let entries = 0;

function remember(companies) {
  entries += 1;
  const id = `${Date.now()}-${entries}`;
  chosenAt.set(id, companies);
  return id;
}

export function useCompanyHistory(view, choose) {
  const latest = useRef(choose);
  latest.current = choose;
  // Listens only while the new Home is on screen, so Back from a report never changes the choice made since.
  useEffect(() => {
    const onPop = (event) => {
      const id = event.state?.jodHome;
      if (id) latest.current(chosenAt.get(id) ?? 'all');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return {
    open(code) {
      window.history.replaceState({ jodHome: remember(view.companies) }, '');
      window.history.pushState({ jodHome: remember(code), opened: true }, '');
      latest.current(code);
    },
    back() {
      const state = window.history.state;
      if (state?.opened && chosenAt.has(state.jodHome)) window.history.back();
      else latest.current('all');
    },
  };
}
