// Invoiced keeps the old entries that were moved over from the former system (document type ZZ), so that it agrees
// with SAP's own total. This says so, with how much and how many lines, for the companies that have them. The server
// sends `migration_entries`; no field or no matching row means no note.
import { formatMoneyResult } from './compare-model.js';
import { useReportNumberPreferences } from './report-values.jsx';

// Above this many companies the list is folded away, so the note stays one line.
const IN_LINE = 3;

// One entry per company, for one basis. A company can have several currencies in document currency.
export function migrationRows(entries, { basis, currency, companies } = {}) {
  const byCompany = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry.basis !== basis) continue;
    if (currency && entry.currency !== currency) continue;
    if (companies && !companies.includes(entry.company_code)) continue;
    const parts = byCompany.get(entry.company_code) ?? [];
    byCompany.set(entry.company_code, [...parts, entry]);
  }
  return [...byCompany].sort(([a], [b]) => a.localeCompare(b)).map(([company, parts]) => ({ company, parts }));
}

const linesText = (count) => `${count} ${Number(count) === 1 ? 'line' : 'lines'}`;

function partText(part, preferences) {
  const missing = Number(part.lines_without_rate ?? 0);
  // In EUR there is no amount at all when no line has a rate. That is never shown as zero.
  if (part.total === null || part.total === undefined || part.total === '') {
    return `no EUR rate (${linesText(part.lines)})`;
  }
  const money = formatMoneyResult(part.total, { currency: part.currency, preferences, display: 'exact' });
  const without = missing > 0 ? `, ${missing} without a rate` : '';
  return `${money.ok ? money.text : '—'} (${linesText(part.lines)}${without})`;
}

export function MigrationNote({ entries, basis = 'LOCAL', currency, companies }) {
  const preferences = useReportNumberPreferences();
  const rows = migrationRows(entries, { basis, currency, companies });
  if (rows.length === 0) return null;
  const texts = rows.map(({ company, parts }) => ({
    company, text: `${company} ${parts.map((part) => partText(part, preferences)).join(' and ')}`,
  }));
  const lead = 'Includes entries moved over from the old system';
  if (texts.length <= IN_LINE) {
    return <p role="note" className="muted migration-note">{lead}: {texts.map((row) => row.text).join(' · ')}.</p>;
  }
  return (
    <details role="note" className="muted migration-note">
      <summary>{lead}, in {texts.length} companies</summary>
      <ul>{texts.map((row) => <li key={row.company}>{row.text}</li>)}</ul>
    </details>
  );
}
