// The synthetic case: the rows of each CSV file, and the hand-worked result.
import { readFileSync } from 'node:fs';
import { parseCsv } from '../../load/synthetic.ts';

const file = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');

export function readCase() {
  const names = ['companies', 'partners', 'finance_list', 'order_accounts', 'documents', 'items', 'ledger', 'paid_events',
    'account_list', 'account_groups', 'migration_document_types'];
  const input = Object.fromEntries(names.map((name) => [name, parseCsv(file(`input/${name}.csv`)).rows]));
  return { input, expected: JSON.parse(file('expected.json')) };
}
