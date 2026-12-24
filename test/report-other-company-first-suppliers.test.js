// Supplier report contracts: exact signed class amounts, integer PO counts,
// distinct states and no local money coercion. Synthetic values only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  SUPPLIER_CLASSES, classLabel, postingDates, supplierAmount,
} from '../app/dashboard/pages/supplier-classes/present.js';
import {
  poCount, serviceCoverage,
} from '../app/dashboard/pages/supplier-po-counts/present.js';

const readPage = (folder, name) => readFileSync(
  new URL(`../app/dashboard/pages/${folder}/${name}`, import.meta.url), 'utf8',
);

test('supplier class amounts stay currency-specific, signed, grouped and never coerced to zero', () => {
  const meta = { iso: 'BHD', basis: 'DOCUMENT', company: 'S001', effectiveDates: '2026-03-01 to 2026-03-31' };
  const ready = supplierAmount('777.123400', { ...meta, label: 'Creditor' });
  assert.equal(ready.ok, true);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.display, 'BHD 777.12');
  assert.match(ready.ariaLabel, /Creditor: /);
  assert.match(ready.ariaLabel, /company S001/);
  assert.match(ready.ariaLabel, /basis DOCUMENT/);
  assert.match(ready.ariaLabel, /effective 1 Mar 2026 to 31 Mar 2026/);
  assert.match(ready.ariaLabel, /exact source 777\.123400/);

  const credit = supplierAmount('-100.5000', { iso: 'JPY', basis: 'LOCAL', company: 'S001' });
  assert.equal(credit.display, 'JPY (100.50)');
  assert.equal(credit.isZero, false);

  const zero = supplierAmount('0.000000', meta);
  assert.equal(zero.state, 'zero');
  assert.equal(zero.display, 'BHD 0.00');
  assert.match(zero.ariaLabel, /status Published zero/);

  const long = supplierAmount('9007199254740993.01', { iso: 'BHD', basis: 'DOCUMENT', company: 'S001' });
  assert.equal(long.display, 'BHD 9,007,199,254,740,993.01');

  const missing = supplierAmount(null, meta);
  assert.equal(missing.state, 'null');
  assert.notEqual(missing.display, 'BHD 0.00');

  const noCurrency = supplierAmount('10.00', { basis: 'LOCAL', company: 'S001' });
  assert.equal(noCurrency.state, 'unsupported');
  assert.match(noCurrency.reason, /currency is missing/i);

  assert.deepEqual(SUPPLIER_CLASSES.map(([key]) => key), [
    'CREDITOR', 'SUBCONTRACTOR', 'INTERNAL_EMPLOYEE', 'INTERCOMPANY', 'PROVISIONAL_OTHER', 'UNCLASSIFIED',
  ]);
  assert.equal(classLabel('UNCLASSIFIED'), 'Unclassified');
  assert.equal(classLabel('UNKNOWN_KEY'), 'UNKNOWN_KEY');
  assert.equal(postingDates({ from: '2026-03-01', to: '2026-03-31' }, null), '1 Mar 2026 to 31 Mar 2026');
  assert.equal(
    postingDates(
      { from: '2026-03-10', to: '2026-03-20', narrowed: true },
      { covered_from: '2026-03-01', covered_to: '2026-03-31' },
    ),
    '10 Mar 2026 to 20 Mar 2026',
  );
  assert.equal(postingDates({}, { covered_from: '2025-01-01', covered_to: '2025-12-31' }), '1 Jan 2025 to 31 Dec 2025');
  assert.equal(postingDates({}, {}), undefined);
});

test('supplier PO counts stay whole integers, group only above 999 and keep missing distinct', () => {
  assert.equal(poCount(12).display, '12');
  assert.equal(poCount('100100').display, '100,100');
  assert.equal(poCount(100, { label: 'Distinct ORDERED POs' }).ariaLabel, 'Distinct ORDERED POs: 100; status Published; exact source 100');
  assert.equal(poCount('1.5').ok, false);
  assert.equal(poCount(null).state, 'null');
  assert.notEqual(poCount(null).display, '0');
  assert.equal(poCount('0').state, 'zero');
  assert.equal(serviceCoverage({ date_from: '2025-01-01', date_to: '2025-01-31' }), '1 Jan 2025 to 31 Jan 2025');
  assert.equal(serviceCoverage({}), null);
});

test('supplier pages use the shared typed renderer and state panels without local Number money coercion', () => {
  for (const folder of ['supplier-classes', 'supplier-po-counts']) {
    const source = readPage(folder, 'index.jsx');
    assert.match(source, /ReportNumber/, `${folder} uses ReportNumber`);
    assert.match(source, /ReportStatePanel/, `${folder} uses ReportStatePanel`);
    assert.doesNotMatch(source, /\bparseFloat\b/, `${folder} has no parseFloat`);
    assert.doesNotMatch(source, /Number\([^)]*(?:amount|total|invoiced|po_count)/i, `${folder} does not coerce counts or amounts through Number`);
  }
  const classes = readPage('supplier-classes', 'index.jsx');
  assert.match(classes, /No supplier class amounts in this scope/);
  assert.match(classes, /state="truncated"[\s\S]*Narrow the supported posting-date range/);
  assert.match(classes, /supplier-class request pinned to this version/);
  const counts = readPage('supplier-po-counts', 'index.jsx');
  assert.match(counts, /The service returns the full returned population highest PO count first before paging/);
  assert.match(counts, /the sort control changes display order only/);
  assert.match(counts, /Order status: ORDERED only/);
  assert.match(counts, /Counts are never spend or share claims/);
});
