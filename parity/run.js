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
const actual = calculateInvoiced(rows, controls);
assert.deepEqual(actual, expected, 'Invoiced totals and contributing row keys differ from reference parity');
process.stdout.write('Invoiced parity passed (totals and row keys match).\n');
