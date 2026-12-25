// The intercompany account list on Admin Settings.
import { datedText } from '../../date-format.js';
import CsvList from './CsvList.jsx';
import { DIRECTIONS, NATURES, STATES, listSummary } from './account-list.js';

const LIST = {
  service: 'odata/v4/intercompany-accounts/',
  title: 'Intercompany account list',
  intro: 'Which G/L accounts are goods and services, dividends, loans, other or clearing. Finance confirms each account. '
    + 'A file replaces the whole list. A report already published on a load is not rebuilt, so a change shows after the '
    + 'next load.',
  noun: 'account',
  fileLabel: 'CSV file with the columns chart, account, nature, direction, state',
  tableLabel: 'Accounts',
  keyOf: (row) => `${row.chart}|${row.account}`,
  summary: listSummary,
  columns: [
    ['Chart', (row) => row.chart],
    ['Account', (row) => row.account],
    ['Nature', (row) => NATURES[row.nature] ?? row.nature],
    ['Direction', (row) => DIRECTIONS[row.direction] ?? '—'],
    ['State', (row) => STATES[row.state] ?? row.state],
    ['Changed by', (row) => row.changed_by],
    ['Changed on', (row) => (row.changed_at ? datedText(row.changed_at) : '—')],
  ],
};

export default function AccountList() {
  return <CsvList list={LIST} />;
}
