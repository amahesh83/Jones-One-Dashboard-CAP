// AUD-73, AUD-85: a list of companies starts with its first few, so that the page neither grows by screens when the
// rows arrive nor runs on for dozens of screens on a phone.
export const SHORT_LIST = 8;

// The first few, with the one the reader has chosen ahead of them.
export function shortList(items, keep = () => false) {
  const chosen = items.filter(keep);
  return [...chosen, ...items.filter((item) => !keep(item))].slice(0, SHORT_LIST);
}

// Where the short list is not the largest or the newest, the caller says how the first few were picked.
export function ShortListToggle({ total, expanded, onChange, order = '' }) {
  if (total <= SHORT_LIST) return null;
  return (
    <div className="short-list-more">
      <span role="status">{`${expanded ? total : SHORT_LIST} of ${total} companies${!expanded && order ? `, ${order}` : ''}`}</span>
      <button type="button" className="short-list-button" aria-expanded={expanded} onClick={() => onChange(!expanded)}>
        {expanded ? 'Show fewer companies' : `Show all ${total} companies`}
      </button>
    </div>
  );
}
