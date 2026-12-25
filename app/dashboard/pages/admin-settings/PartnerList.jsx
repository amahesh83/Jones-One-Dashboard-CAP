// The group partner list on Admin Settings.
import { datedText } from '../../date-format.js';
import CsvList from './CsvList.jsx';
import { SIDES, STATES, partnerSummary } from './partner-list.js';

const LIST = {
  service: 'odata/v4/intercompany-partner-list/',
  title: 'Group partner list',
  intro: 'Supplier and customer numbers that are group companies, or are not, where SAP gives no sign or a misleading '
    + 'one. A number marked outside is left out only when a trading partner is its one sign. A file replaces the whole '
    + 'list. A report already published on a load is not rebuilt, so a change shows after the next load.',
  noun: 'number',
  fileLabel: 'CSV file with the columns side, number, company, state and, if wanted, evidence',
  tableLabel: 'Numbers',
  keyOf: (row) => `${row.side}|${row.number}`,
  summary: partnerSummary,
  columns: [
    ['Side', (row) => SIDES[row.side] ?? row.side],
    ['Number', (row) => row.number],
    ['Company', (row) => row.company || '—'],
    ['State', (row) => STATES[row.state] ?? row.state],
    ['Evidence', (row) => row.evidence || '—'],
    ['Changed by', (row) => row.changed_by],
    ['Changed on', (row) => (row.changed_at ? datedText(row.changed_at) : '—')],
  ],
};

export default function PartnerList() {
  return <CsvList list={LIST} />;
}
