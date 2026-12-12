import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseCsv } from '../srv/measures/csv.ts';
import { calculateLifecycle, calculatePaymentStatuses, PAYMENT, PO_LINE_VOCABULARY, UNKNOWN } from '../srv/measures/lifecycle.ts';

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
const invoiceOptions = { currency_decimals: { USD: 2, EUR: 2, JPY: 0 }, company_currencies: { S001: 'JPY' } };
const precision = { USD: 2, EUR: 2, JPY: 0 };
const calculate = (poRows = scenario.rows, settings = scenario.settings) => calculateLifecycle(
  poRows, poOptions({ settings }), invoiceRows, invoiceOptions, paymentRows, precision,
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
  const result = calculatePaymentStatuses(
    invoiceRows.filter(({ document_key }) => document_key === 'I8'), invoiceOptions,
    paymentRows.filter(({ invoice_key }) => invoice_key === 'I8'), precision, ['S001'],
  );
  assert.deepEqual(result.groups, [
    { company_code: 'S001', origin: 'NON_PO', status: 'PARTIALLY_SETTLED', currency: 'USD', invoice_count: 1, document_net: '30.00' },
    { company_code: 'S001', origin: 'PO', status: 'PARTIALLY_SETTLED', currency: 'USD', invoice_count: 1, document_net: '100.00' },
  ]);
});



