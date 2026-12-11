import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateInvoiced } from '../srv/invoiced.ts';

function csv(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const columns = header.split(',');
  return lines.map((line) => Object.fromEntries(line.split(',').map((value, index) => [columns[index], value])));
}

const inputDir = new URL('./invoiced/input/', import.meta.url);
const rows = csv(readFileSync(new URL('ledger.csv', inputDir), 'utf8'));
const controls = JSON.parse(readFileSync(new URL('controls.json', inputDir), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('./invoiced/expected.json', import.meta.url), 'utf8'));
const { groups, posting_date_cases: dateCases = [] } = expected;
assert.deepEqual(calculateInvoiced(rows, controls), { groups }, 'Invoiced totals and contributing row keys differ from reference parity');
for (const range of dateCases) {
  const actual = calculateInvoiced(rows, { ...controls, date_from: range.from, date_to: range.to });
  assert.deepEqual(actual, { groups: range.groups }, `Invoiced posting-date parity differs for ${range.from}..${range.to}`);
}
process.stdout.write('Invoiced parity passed (totals, row keys, and date scope match).\n');
