// The words shared by the panels that hold a list an admin replaces with a CSV file. The service checks a file and
// keeps the list; these only say what an upload did.

// The service takes a body of 1 MB; a list of the most rows it allows is far smaller.
export const MOST_BYTES = 900_000;

export const counted = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function lastChanged(rows, dated) {
  const last = rows.reduce((found, row) => (String(row.changed_at) > String(found.changed_at) ? row : found));
  return last.changed_at ? ` Last changed ${dated(last.changed_at)} by ${last.changed_by}.` : '';
}

/** The rows a chosen file holds: its lines after the header, blank lines at the end left out. */
export function fileRows(csv) {
  const lines = String(csv).split(/\r?\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return Math.max(0, lines.length - 1);
}

export function replacedWords({ added, changed, removed }) {
  if (!added && !changed && !removed) return 'The file holds the same list. Nothing changed.';
  return `The list was replaced: ${added} added, ${changed} changed, ${removed} removed.`;
}

export function refusedWords(error) {
  if (error?.status === 401) return 'Your sign-in may have expired. Sign in again, then retry. Nothing was changed.';
  if (error?.status === 403) return 'You do not have permission to change the list. Nothing was changed.';
  if (error?.status === 413) return 'The file is too large. Nothing was changed.';
  // The service names the line that is wrong, never what the line holds.
  if (error?.status === 400 && error.message) return `${String(error.message).replace(/\.$/, '')}. Nothing was changed.`;
  return 'No answer came back. Reload the page to see whether the list changed.';
}
