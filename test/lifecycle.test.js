import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseCsv } from '../srv/measures/csv.ts';
import { calculateLifecycle, calculatePaymentStatuses, calculatePoLineStatuses, PAYMENT, PO_LINE_VOCABULARY, UNKNOWN } from '../srv/measures/lifecycle.ts';
import { canonicalLifecycleRow, lifecycleRowsMatch } from '../srv/lifecycle-publish.ts';

const json = (url) => JSON.parse(readFileSync(new URL(url, import.meta.url), 'utf8'));
const csv = (url) => {
  const [header, ...values] = parseCsv(readFileSync(new URL(url, import.meta.url), 'utf8'));
  return values.map((value) => Object.fromEntries(header.map((field, index) => [field, value[index]])));
};
const scenario = json('../parity/open-commitment/input/scenario.json');
const invoiceRows = csv('../parity/lifecycle/input/invoices.csv');
const paymentRows = csv('../parity/lifecycle/input/payments.csv');

function poOptions(overrides = {}) {
  return {
    currency_decimals: scenario.currency_decimals,
    company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) => ({ basis, company_code, currency, received, invoiced })),
    settings: { ...scenario.settings },
    companies: [...scenario.companies],
    ...overrides,
  };
}
const invoiceOptions = {
  currency_decimals: { USD: 2, EUR: 2, JPY: 0 }, company_currencies: { S001: 'JPY' },
  controls: [
    ['DOCUMENT', 'S001', 'USD', 11, '630.00'],
    ['LOCAL', 'S001', 'JPY', 11, '630'],
  ],
};
const precision = { USD: 2, EUR: 2, JPY: 0 };
const paymentOptions = {
  source_id: 'lifecycle-synthetic-v1', complete_companies: ['S001'], currency_decimals: precision,
  company_currencies: { S001: 'JPY' },
  controls: [
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'USD', count: 7, gross: '540.00', net: '540.00' },
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'EUR', count: 1, gross: '100.00', net: '100.00' },
    { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', count: 8, gross: '640', net: '640' },
  ],
};
const calculate = (poRows = scenario.rows, settings = scenario.settings) => calculateLifecycle(
  poRows, poOptions({ settings }), invoiceRows, invoiceOptions, paymentRows, paymentOptions,
);

function lineStatus(result, document) {
  return Object.fromEntries(result.po_line_statuses.flatMap((group) =>
    group.row_keys.filter(([key]) => key === document).map(() => [group.dimension, group.status])));
}

test('4.8 follows independent PO-line precedence and preserves return sign', () => {
  const result = calculate();
  assert.deepEqual(lineStatus(result, '5000000001'), { DELIVERY: 'PARTIALLY_DELIVERED', INVOICE: 'PARTIALLY_INVOICED' });
  assert.deepEqual(lineStatus(result, '5000000002'), { DELIVERY: 'COMPLETED', INVOICE: 'PARTIALLY_INVOICED' });
  assert.deepEqual(lineStatus(result, '5000000003'), { DELIVERY: 'PARTIALLY_DELIVERED', INVOICE: 'FINAL' });
  assert.deepEqual(lineStatus(result, '5000000004'), { DELIVERY: 'DELIVERED', INVOICE: 'NOT_EXPECTED' });
  assert.deepEqual(lineStatus(result, '5000000005'), { DELIVERY: 'CANCELLED', INVOICE: 'CANCELLED' });
  const returned = result.po_line_statuses.find((group) => group.row_keys.some(([key]) => key === '5000000008') && group.dimension === 'DELIVERY');
  assert.equal(returned?.document_net, '70.000'); // other delivered rows plus the -30.000 return
  assert.equal(result.po_line_statuses.every((group) => group.currency === 'BHD' || group.currency === 'EUR'), true);
  assert.deepEqual([...new Set(result.po_line_statuses.map(({ dimension }) => dimension))].sort(), ['DELIVERY', 'INVOICE']);
});

test('4.8 a deleted line carries its signed net as CANCELLED, not its consumed value', () => {
  // Row 5000000005 is DELETED with net 50.000 and consumed 0.000. EXP_LIFECYCLE (50-expected-po-side.sql)
  // groups SG*NET_DOC under CANCELLED, while Committed counts the same line at CONS_DOC; the two must not
  // be confused. ACTIVE lines are never CANCELLED, so the source's ACTIVE+DELETED sum (CTL_LIFECYCLE)
  // lands the deleted line alone in this group.
  const result = calculate();
  for (const dimension of ['DELIVERY', 'INVOICE']) {
    const cancelled = result.po_line_statuses.find((group) => group.dimension === dimension &&
      group.status === 'CANCELLED' && group.company_code === 'S001' && group.currency === 'BHD');
    assert.deepEqual([cancelled?.line_count, cancelled?.document_net], [1, '50.000'], dimension);
    assert.deepEqual(cancelled?.row_keys, [['5000000005', '00010']], dimension);
  }
});

test('4.8 return lines sign the group amount negative while progress compares unsigned magnitudes', () => {
  // DELIVERED (S001/PO/BHD): three plain lines (75.000 + 20.000 + 15.000) and two returns
  // (-30.000, -10.000) = 70.000 over 5 lines. The returns are DELIVERED because their unsigned
  // received equals their unsigned net; only the group amount carries the return sign.
  const result = calculate();
  const delivered = result.po_line_statuses.find((group) => group.dimension === 'DELIVERY' &&
    group.status === 'DELIVERED' && group.company_code === 'S001' && group.category === 'PO' && group.currency === 'BHD');
  assert.deepEqual([delivered?.line_count, delivered?.document_net], [5, '70.000']);
  assert.ok(delivered.row_keys.some(([key]) => key === '5000000008'));
  assert.ok(delivered.row_keys.some(([key]) => key === '5000000009'));
});

test('4.8 a status group whose signed nets cancel to zero is still present, never absent', () => {
  const plain = scenario.rows.find((row) => row.document_key === '5000000006');
  const returned = { ...plain, document_key: '5000000099', return_item: 'Y' };
  const rows = [plain, returned];
  const options = poOptions({
    companies: ['S001'],
    controls: [
      { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', count: 2, total: '40.000' },
      { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', count: 2, total: '4000' },
    ],
    progress_controls: [
      { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', received: '40.000', invoiced: '50.000' },
      { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', received: '4000', invoiced: '5000' },
    ],
  });
  const groups = calculatePoLineStatuses(rows, options);
  assert.deepEqual(groups.map(({ dimension, status, line_count, document_net }) =>
    [dimension, status, line_count, document_net]),
  [['DELIVERY', 'DELIVERED', 2, '0.000'], ['INVOICE', 'INVOICED', 2, '0.000']]);
});

test('4.8 PO lifecycle accepts canonical currency precision through nine places', () => {
  const options = poOptions({ currency_decimals: { ...scenario.currency_decimals, EUR: 9 } });
  const result = calculateLifecycle(scenario.rows, options, invoiceRows, invoiceOptions, paymentRows, paymentOptions);
  const euro = result.po_line_statuses.filter(({ currency }) => currency === 'EUR');
  assert.ok(euro.length > 0);
  assert.ok(euro.every(({ document_net }) => /^-?\d+\.\d{9}$/.test(document_net)));
});

test('4.8 uses Committed category/state scope and rejects incomplete progress instead of reporting not-done', () => {
  const blocked = calculate(scenario.rows, { ...scenario.settings, included_states: ['ACTIVE', 'BLOCKED'] });
  assert.ok(blocked.po_line_statuses.some(({ row_keys }) => row_keys.some(([key]) => key === '5000000010')));
  const noSchedule = calculate(scenario.rows, { ...scenario.settings, categories: ['PO'] });
  assert.equal(noSchedule.po_line_statuses.some(({ row_keys }) => row_keys.some(([key]) => key === '5000000011')), false);
  const incomplete = scenario.rows.map((row) => row.document_key === '5000000001' ? { ...row, received_document: undefined } : row);
  assert.throws(() => calculate(incomplete), /progress|amount|string|invalid line keys/i);
});

test('4.8 UNKNOWN remains a distinct delivery/invoice value; payment has no UNKNOWN', () => {
  assert.ok(PO_LINE_VOCABULARY.DELIVERY.includes(UNKNOWN));
  assert.ok(PO_LINE_VOCABULARY.INVOICE.includes(UNKNOWN));
  assert.notEqual(UNKNOWN, 'NOT_DELIVERED');
  assert.notEqual(UNKNOWN, 'NOT_INVOICED');
  assert.equal(PAYMENT.includes(UNKNOWN), false);
  assert.equal(calculate().po_line_statuses.some(({ status }) => status === UNKNOWN), false,
    'complete canonical progress data has no current UNKNOWN producer');
});

test('4.8 payment statuses keep reversals, non-cash settlements, mixed origins and down payments separate', () => {
  const result = calculate();
  const statuses = result.payment_statuses.map(({ origin, status, invoice_count, document_net }) => [origin, status, invoice_count, document_net]);
  assert.deepEqual(statuses, [
    ['NON_PO', 'PARTIALLY_SETTLED', 1, '30.00'],
    ['NON_PO', 'UNPAID', 1, '100.00'],
    ['PO', 'CURRENCY_MISMATCH', 1, '100.00'],
    ['PO', 'PAID', 1, '100.00'],
    ['PO', 'PARTIALLY_SETTLED', 2, '200.00'],
    ['PO', 'REVERSED', 1, '0.00'],
    ['PO', 'SETTLED_WITHOUT_CASH', 1, '100.00'],
  ]);
  assert.deepEqual(result.down_payments, [{ company_code: 'S001', count: 1 }]);
  assert.deepEqual([...new Set(result.payment_statuses.map(({ status }) => status))].sort(), [...PAYMENT].sort());
  assert.equal(result.payment_statuses.some(({ origin }) => origin === 'PO' && origin === 'NON_PO'), false);
});

test('4.8 mixed invoice origin shares one status while preserving each origin amount', () => {
  const i8Payments = paymentRows.filter(({ invoice_key }) => invoice_key === 'I8');
  const result = calculatePaymentStatuses(
    invoiceRows.filter(({ document_key }) => document_key === 'I8'),
    { ...invoiceOptions, controls: [['DOCUMENT', 'S001', 'USD', 2, '130.00'], ['LOCAL', 'S001', 'JPY', 2, '130']] },
    i8Payments,
    { source_id: 'lifecycle-i8-synthetic-v1', complete_companies: ['S001'], currency_decimals: precision,
      company_currencies: { S001: 'JPY' }, controls: [
      { basis: 'DOCUMENT', company_code: 'S001', currency: 'USD', count: 1, gross: '50.00', net: '50.00' },
      { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', count: 1, gross: '50', net: '50' },
    ] }, ['S001'],
  );
  assert.deepEqual(result.groups, [
    { company_code: 'S001', origin: 'NON_PO', status: 'PARTIALLY_SETTLED', currency: 'USD', invoice_count: 1, document_net: '30.00' },
    { company_code: 'S001', origin: 'PO', status: 'PARTIALLY_SETTLED', currency: 'USD', invoice_count: 1, document_net: '100.00' },
  ]);
});

test('4.8 applies reversal signs to non-cash offsets regardless of debit/credit', () => {
  const reversals = [
    { ...paymentRows.find(({ payment_key }) => payment_key === '7005'),
      payment_key: '7009', payment_date: '2026-02-01', reversal: 'Y' },
    { ...paymentRows.find(({ payment_key }) => payment_key === '7008'),
      payment_key: '7010', payment_date: '2026-02-02', reversal: 'Y' },
  ];
  const controls = paymentOptions.controls.map((control) => ({ ...control }));
  controls.find(({ basis, currency }) => basis === 'DOCUMENT' && currency === 'USD').count += 2;
  controls.find(({ basis, currency }) => basis === 'DOCUMENT' && currency === 'USD').gross = '690.00';
  controls.find(({ basis, currency }) => basis === 'DOCUMENT' && currency === 'USD').net = '690.00';
  controls.find(({ basis, currency }) => basis === 'LOCAL' && currency === 'JPY').count += 2;
  controls.find(({ basis, currency }) => basis === 'LOCAL' && currency === 'JPY').gross = '790';
  controls.find(({ basis, currency }) => basis === 'LOCAL' && currency === 'JPY').net = '790';
  const result = calculatePaymentStatuses(invoiceRows, invoiceOptions, [...paymentRows, ...reversals],
    { ...paymentOptions, controls }, ['S001']);
  assert.ok(result.groups.some(({ origin, status, invoice_count, document_net }) =>
    origin === 'PO' && status === 'UNPAID' && invoice_count === 2 && document_net === '200.00'));
  assert.ok(result.groups.some(({ origin, status, invoice_count, document_net }) =>
    origin === 'NON_PO' && status === 'UNPAID' && invoice_count === 2 && document_net === '130.00'));
});

test('4.8 refuses incomplete payment input when its source controls are unchanged', () => {
  const missingSettlement = paymentRows.filter(({ payment_key }) => payment_key !== '7001');
  assert.throws(() => calculatePaymentStatuses(invoiceRows, invoiceOptions, missingSettlement, paymentOptions, ['S001']),
    /controls differ/);
  const tamperedGross = paymentRows.map((row) => row.payment_key === '7001'
    ? { ...row, gross_document: '101.00', gross_local: '101' } : row);
  const tamperedNet = paymentRows.map((row) => row.payment_key === '7001'
    ? { ...row, net_document: '101.00', net_local: '101' } : row);
  for (const rows of [tamperedGross, tamperedNet]) {
    assert.throws(() => calculatePaymentStatuses(invoiceRows, invoiceOptions, rows, paymentOptions, ['S001']), /controls differ/);
  }
  assert.throws(() => calculatePaymentStatuses(invoiceRows, invoiceOptions, paymentRows,
    { ...paymentOptions, max_rows: 7 }, ['S001']), /Complete bounded payment ledger/);
});

test('4.8 refuses an incomplete invoice ledger when its signed controls are unchanged', () => {
  const missingInvoiceLine = invoiceRows.filter(({ document_key, line_key }) => !(document_key === 'I8' && line_key === '002'));
  assert.throws(() => calculatePaymentStatuses(missingInvoiceLine, invoiceOptions, paymentRows, paymentOptions, ['S001']),
    /Invoice count or signed amount controls differ/);
  const uncontrolledInvoices = { ...invoiceOptions, controls: undefined };
  assert.throws(() => calculatePaymentStatuses(invoiceRows, uncontrolledInvoices, paymentRows, paymentOptions, ['S001']),
    /Complete invoice ledger controls required/);
});

test('4.8 checks complete payment controls before applying company scope', () => {
  const outsideCompany = { ...paymentRows[0], company_code: 'S002', payment_key: '7011', invoice_key: 'OUTSIDE' };
  assert.throws(() => calculatePaymentStatuses(invoiceRows, invoiceOptions, [...paymentRows, outsideCompany],
    { ...paymentOptions, company_currencies: { S001: 'JPY', S002: 'JPY' } }, ['S001']), /coverage|controls differ/);
});

test('4.8 requires explicit payment coverage for every invoice company before reporting UNPAID', () => {
  const s002Invoice = { ...invoiceRows[0], company_code: 'S002', document_key: 'S002-I1',
    currency_local: 'JPY', net_local: '100' };
  const rows = [...invoiceRows, s002Invoice];
  const controls = [
    ...invoiceOptions.controls,
    ['DOCUMENT', 'S002', 'USD', 1, '100.00'], ['LOCAL', 'S002', 'JPY', 1, '100'],
  ];
  const options = { ...invoiceOptions, company_currencies: { S001: 'JPY', S002: 'JPY' }, controls };
  assert.throws(() => calculatePaymentStatuses(rows, options, paymentRows, paymentOptions, ['S001', 'S002']), /coverage/);
  const covered = calculatePaymentStatuses(rows, options, paymentRows,
    { ...paymentOptions, complete_companies: ['S001', 'S002'] }, ['S001', 'S002']);
  assert.deepEqual(covered.groups.filter(({ company_code }) => company_code === 'S002').map(({ status, invoice_count, document_net }) =>
    [status, invoice_count, document_net]), [['UNPAID', 1, '100.00']]);
});

test('4.8 allows a zero-row payment extract only for explicitly covered invoice companies', () => {
  const empty = calculatePaymentStatuses(invoiceRows, invoiceOptions, [],
    { ...paymentOptions, controls: [] }, ['S001']);
  assert.deepEqual(empty.groups.map(({ origin, status, invoice_count }) => [origin, status, invoice_count]), [
    ['NON_PO', 'UNPAID', 2], ['PO', 'REVERSED', 1], ['PO', 'UNPAID', 5],
  ]);
  assert.throws(() => calculatePaymentStatuses(invoiceRows, invoiceOptions, [],
    { ...paymentOptions, complete_companies: [], controls: [] }, ['S001']), /coverage/);
});

test('4.8 applies invoice-date bounds to documents and payment-date bounds to down payments only', () => {
  const multiDateInvoice = invoiceRows.map((row) => row.document_key === 'I8'
    ? { ...row, posting_date: row.line_key === '001' ? '2026-01-15' : '2026-01-08' } : row);
  const earliestLine = calculatePaymentStatuses(multiDateInvoice,
    { ...invoiceOptions, date_from: '2026-01-08', date_to: '2026-01-08' }, paymentRows, paymentOptions, ['S001']);
  assert.deepEqual(earliestLine.groups, [
    { company_code: 'S001', origin: 'NON_PO', status: 'PARTIALLY_SETTLED', currency: 'USD', invoice_count: 1, document_net: '30.00' },
    { company_code: 'S001', origin: 'PO', status: 'PARTIALLY_SETTLED', currency: 'USD', invoice_count: 1, document_net: '100.00' },
  ]);
  assert.deepEqual(earliestLine.down_payments, [], 'the January 16 down payment is outside this window');

  const reversal = { ...invoiceRows[0], document_key: 'I1-R', posting_date: '2026-02-01',
    event_kind: 'REVERSAL', net_document: '-100.00', net_local: '-100', reversal_document: 'I1', reversal_line: '001' };
  const reversedInvoiceOptions = { ...invoiceOptions, controls: invoiceOptions.controls.map(([basis, company, currency, count]) => [
    basis, company, currency, count + 1, basis === 'DOCUMENT' ? '530.00' : '530',
  ]) };
  const laterReversal = calculatePaymentStatuses([...invoiceRows, reversal],
    { ...reversedInvoiceOptions, date_from: '2026-01-01', date_to: '2026-01-01' }, paymentRows, paymentOptions, ['S001']);
  assert.deepEqual(laterReversal.groups, [
    { company_code: 'S001', origin: 'PO', status: 'REVERSED', currency: 'USD', invoice_count: 1, document_net: '0.00' },
  ]);

  const downPaymentDate = calculatePaymentStatuses(invoiceRows,
    { ...invoiceOptions, date_from: '2026-01-16', date_to: '2026-01-16' }, paymentRows, paymentOptions, ['S001']);
  assert.deepEqual(downPaymentDate.groups, []);
  assert.deepEqual(downPaymentDate.down_payments, [{ company_code: 'S001', count: 1 }]);
});

test('stage canonicalization reads equivalent CORE row shapes as the calculated rows, value for value', () => {
  const group = { group_kind: 'PO_LINE', company_code: 'S001', category: 'PO', dimension: 'DELIVERY',
    status: 'PARTIALLY_DELIVERED', currency: 'BHD', line_count: 5, document_net: '70.000' };
  const hana = { LOAD_ID: 'abc', DOCUMENT_NET: '70.000000000', LINE_COUNT: '5', CURRENCY: 'BHD ',
    STATUS: 'PARTIALLY_DELIVERED  ', DIMENSION: 'DELIVERY ', CATEGORY: ' PO', COMPANY_CODE: 'S001  ', GROUP_KIND: 'PO_LINE' };
  assert.equal(lifecycleRowsMatch([hana], [group]), true);
  assert.deepEqual(canonicalLifecycleRow(hana), canonicalLifecycleRow(group));
  assert.equal(lifecycleRowsMatch([{ ...hana, DOCUMENT_NET: 70 }], [{ ...group, document_net: 70 }]), true);
  const down = { COMPANY_CODE: 'S002 ', COUNT: '3', LOAD_ID: 'abc' };
  assert.equal(lifecycleRowsMatch([down], [{ company_code: 'S002', count: 3 }]), true);
  // Canonicalization is not a weakening: a different count, amount or status still differs.
  assert.equal(lifecycleRowsMatch([{ ...hana, LINE_COUNT: '6' }], [group]), false);
  assert.equal(lifecycleRowsMatch([{ ...hana, DOCUMENT_NET: '70.000000001' }], [group]), false);
  assert.equal(lifecycleRowsMatch([{ ...hana, STATUS: 'DELIVERED' }], [group]), false);
  // Blank or malformed counts are invalid markers, never zero or null; two distinct invalids never match.
  for (const blank of ['', '   ', null, undefined]) {
    assert.equal(lifecycleRowsMatch([{ ...group, line_count: blank }], [group]), false, `${String(blank)} is not zero`);
  }
  assert.equal(lifecycleRowsMatch([{ ...group, line_count: 'abc' }], [{ ...group, line_count: 'def' }]), false);
  assert.equal(lifecycleRowsMatch([{ ...group, line_count: 1.5 }], [{ ...group, line_count: '1.5' }]), false);
  // Decimal canonicalization keeps whole and fraction digits distinct: amounts below 1 never alias.
  for (const [left, right] of [
    ['0.001', '0.1'], ['0.01', '0.1'], ['0.000000001', '0.1'],
    ['-0.001', '-0.1'], ['-0.001', '0.001'], [70.0000000001, '70'],
  ]) {
    assert.equal(lifecycleRowsMatch([{ ...group, document_net: left }], [{ ...group, document_net: right }]),
      false, `${left} is not ${right}`);
  }
  assert.equal(lifecycleRowsMatch([{ ...group, document_net: 1e-9 }], [{ ...group, document_net: '0.000000001' }]), true);
  assert.equal(lifecycleRowsMatch([{ ...group, document_net: '-0.0' }], [{ ...group, document_net: '0' }]), true);
  // Keys differing only by case never silently overwrite each other (last-wins): a collision is invalid.
  assert.equal(lifecycleRowsMatch([{ ...hana, company_code: 'S001' }], [group]), false);
});
