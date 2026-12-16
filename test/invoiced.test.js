import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateInvoiced, normalizeSourceRows } from '../srv/invoiced.ts';

const options = {
  currency_decimals: { EUR: 2, JPY: 0, BHD: 3 },
  company_currencies: { C1: 'EUR', C2: 'BHD', S001: 'JPY', S002: 'BHD' },
};

function raw(overrides = {}) {
  return {
    source: 'PO', company_code: 'C1', document_key: 'D1', line_key: '001', posting_date: '20260201',
    status: '5', debit_credit: 'S', document_amount: '10.00', currency_document: 'EUR',
    local_amount: '10.00', currency_local: 'EUR', company_currency: 'EUR',
    header_company_code: 'C1', purchase_order: '4500000001',
    ...overrides,
  };
}

function vendor(overrides = {}) {
  return raw({
    source: 'VENDOR', document_key: 'FI1', header_company_code: undefined, purchase_order: '',
    posting_key: '31', debit_credit: 'H', accounting_type: 'BKPF',
    document_amount: '119.00', tax_document: '19.00', local_amount: '119.00', tax_local: '19.00', tax_code: 'V1',
    ...overrides,
  });
}

function calculate(sourceRows, currencyOptions = options) {
  const normalized = normalizeSourceRows(sourceRows, currencyOptions);
  return { result: calculateInvoiced(normalized.rows, currencyOptions), ...normalized };
}

test('I1: only posted RBKP documents are counted', () => {
  const { result, exclusions } = calculate([raw({ status: '1' }), raw({ document_key: 'D2' })]);
  assert.equal(result.groups.length, 2);
  assert.equal(exclusions[0].count, 1);
  assert.match(exclusions[0].reason, /not posted/);
});

test('I2: debit and credit directions are signed for PO and FI vendor lines', () => {
  const { result } = calculate([
    raw({ document_amount: '10.00', local_amount: '10.00' }),
    raw({ document_key: 'D2', line_key: '002', debit_credit: 'H', document_amount: '4.00', local_amount: '4.00' }),
    vendor({ document_key: 'FI1', debit_credit: 'H' }),
    vendor({ document_key: 'FI2', posting_key: '21', debit_credit: 'S', document_amount: '3.00', tax_document: '0.00', local_amount: '3.00', tax_local: '0.00', tax_code: '' }),
  ]);
  const po = result.groups.find((g) => g.basis === 'DOCUMENT' && g.origin === 'PO');
  const nonPo = result.groups.find((g) => g.basis === 'DOCUMENT' && g.origin === 'NON_PO');
  assert.equal(po?.total, '6.00');
  assert.equal(nonPo?.total, '97.00');
  const zeroDocumentCredit = calculate([raw({ debit_credit: 'H', document_amount: '0.00', local_amount: '10.00' })]);
  assert.equal(zeroDocumentCredit.result.groups[1].total, '-10.00');
});

test('I3: a mixed invoice is classified per line, not per document', () => {
  const { result } = calculate([
    raw({ document_key: 'MIXED', document_amount: '12.00', local_amount: '12.00' }),
    vendor({ document_key: 'MIXED', line_key: '002', document_amount: '8.00', tax_document: '0.00', local_amount: '8.00', tax_local: '0.00', tax_code: '' }),
  ]);
  assert.equal(result.groups.find((g) => g.origin === 'PO')?.total, '12.00');
  assert.equal(result.groups.find((g) => g.origin === 'NON_PO')?.total, '8.00');
});

test('I4: valid vendor posting keys and RSEG-free G/L type-B lines count as non-PO', () => {
  const { result, exclusions } = calculate([
    vendor({ document_key: 'FI21', posting_key: '21', debit_credit: 'S', document_amount: '2.00', tax_document: '0.00', local_amount: '2.00', tax_local: '0.00', tax_code: '' }),
    vendor({ document_key: 'FI22', posting_key: '22', debit_credit: 'S', document_amount: '3.00', tax_document: '0.00', local_amount: '3.00', tax_local: '0.00', tax_code: '' }),
    vendor({ document_key: 'FI31', posting_key: '31', debit_credit: 'H', document_amount: '5.00', tax_document: '0.00', local_amount: '5.00', tax_local: '0.00', tax_code: '' }),
    vendor({ document_key: 'FI32', posting_key: '32', debit_credit: 'H', document_amount: '7.00', tax_document: '0.00', local_amount: '7.00', tax_local: '0.00', tax_code: '' }),
    vendor({ document_key: 'OTHER', posting_key: '25' }),
    raw({ source: 'GL', document_key: 'GL1', has_po_lines: false, document_amount: '11.00', local_amount: '11.00' }),
    raw({ source: 'GL', document_key: 'GL2', has_po_lines: false, debit_credit: 'H', document_amount: '4.00', local_amount: '4.00' }),
    raw({ source: 'GL', document_key: 'GL-PO', has_po_lines: true, document_amount: '99.00', local_amount: '99.00' }),
  ]);
  const group = result.groups.find((g) => g.basis === 'DOCUMENT' && g.origin === 'NON_PO');
  assert.equal(group?.total, '14.00');
  assert.deepEqual(group?.row_keys, ['FI21/001', 'FI22/001', 'FI31/001', 'FI32/001', 'GL1/001', 'GL2/001']);
  assert.equal(exclusions.reduce((count, item) => count + item.count, 0), 2);
  assert.match(exclusions.map((item) => item.reason).join(' '), /not non-PO/);
});

test('I5: RMRP vendor lines are not double-counted as non-PO', () => {
  const { result, exclusions } = calculate([vendor({ accounting_type: 'RMRP' })]);
  assert.equal(result.groups.length, 0);
  assert.match(exclusions[0].reason, /invoice verification/);
});

test('I6: special G/L lines are excluded from Invoiced', () => {
  const { result, exclusions } = calculate([vendor({ special_gl: 'A' })]);
  assert.equal(result.groups.length, 0);
  assert.match(exclusions[0].reason, /special G\/L/);
});

test('I7: vendor invoices are net of tax; zero-tax coded lines remain counted and diagnosed', () => {
  const { result, diagnostics } = calculate([
    vendor({ document_amount: '119.00', tax_document: '19.00', local_amount: '119.00', tax_local: '19.00' }),
    vendor({ document_key: 'FI2', document_amount: '20.00', tax_document: '0.00', local_amount: '20.00', tax_local: '0.00' }),
    raw({ source: 'GL', document_key: 'GL1', has_po_lines: false, document_amount: '30.00', local_amount: '30.00' }),
  ]);
  assert.equal(result.groups.find((g) => g.basis === 'DOCUMENT')?.total, '150.00');
  assert.equal(result.groups.find((g) => g.basis === 'LOCAL')?.total, '150.00');
  assert.equal(diagnostics[0].count, 1);
});

test('I8: TCURX scaling happens once and a missing entry defaults to two places', () => {
  const input = [raw({ currency_document: 'JPY', currency_local: 'JPY', company_currency: 'JPY', document_amount: '10.00', local_amount: '10.00' })];
  const { result } = calculate(input, { currency_decimals: { JPY: 0 }, company_currencies: { C1: 'JPY' } });
  assert.equal(result.groups[0].total, '1000');
  const fallback = calculate([raw()], { currency_decimals: {}, company_currencies: { C1: 'EUR' } });
  assert.equal(fallback.result.groups[0].total, '10.00');
  assert.throws(() => calculate([raw({ currency_document: 'BAD' })], { currency_decimals: { BAD: 7 }, company_currencies: { C1: 'EUR' } }),
    (error) => error.code === 'malformed_value' && error.records[0].table_name === 'TCURX' && error.records[0].field_name === 'CURRDEC');
  const bhd = calculate([raw({ document_amount: '1001.25', local_amount: '1001.25', currency_document: 'BHD', currency_local: 'BHD', company_currency: 'BHD' })], { currency_decimals: { BHD: 3 }, company_currencies: { C1: 'BHD' } });
  assert.equal(bhd.result.groups[0].total, '100.125');
});

test('I8a: invalid SAP dates stop as malformed; 00000000 is blank and listed as period unknown', () => {
  for (const posting_date of ['00000101', '20260230', '2026-02-01']) {
    assert.throws(() => calculate([raw({ posting_date })]), (error) =>
      error.code === 'malformed_value' && error.records[0].field_name === 'BUDAT' && error.records[0].value === posting_date);
  }
  const blank = calculate([raw({ posting_date: '00000000' })]);
  assert.deepEqual(blank.result.groups, []);
  assert.deepEqual(blank.exceptions.map((e) => [e.code, e.record.field_name]), [['blank_mandatory_date', 'BUDAT']]);
  assert.deepEqual(blank.exceptions[0].contributions.map((c) => [c.basis, c.period ?? null]), [['UNVALUED', null], ['UNVALUED', null]],
    'no date: count-only markers, never an invented month');
  assert.throws(() => calculateInvoiced([], { ...options, date_from: '0000-01-01', date_to: '0000-01-01' }), /posting date/);
  // The exclusion filters run first: an excluded line with a blank date is skipped for its own reason, not listed.
  const excluded = calculate([vendor({ posting_date: '00000000', posting_key: '25' })]);
  assert.equal(excluded.exceptions.length, 0);
  assert.match(excluded.exclusions[0].reason, /posting key/);
});

test('I9: lines in another company\'s local currency are excluded and counted; a blank local currency is listed', () => {
  const { result, exclusions } = calculate([
    raw({ document_key: 'CROSS', currency_local: 'JPY', company_currency: 'JPY' }),
    raw({ document_key: 'GOOD' }),
  ]);
  assert.equal(result.groups[0].row_keys.join(','), 'GOOD/001');
  assert.equal(exclusions[0].count, 1);
  // Blank local currency with a valid T001: the line is left out and listed (never valued from the document currency alone).
  const blank = calculate([raw({ currency_local: '', company_currency: 'EUR' })]);
  assert.deepEqual(blank.result.groups, []);
  assert.deepEqual(blank.exceptions.map((e) => [e.code, e.record.field_name]), [['blank_local_currency', 'HSWAE']]);
  // DMBTR is always the company currency, so the local contribution is still known and can be taken out of the control.
  assert.deepEqual(blank.exceptions[0].contributions.map((c) => [c.basis, c.currency, c.amount]), [['DOCUMENT', 'EUR', '10.00'], ['LOCAL', 'EUR', '10.00']]);
});

test('I9a: a blank document currency is listed whole-line; the local basis stays valued', () => {
  const blank = calculate([raw({ currency_document: '' })]);
  assert.deepEqual(blank.result.groups, []);
  assert.deepEqual(blank.exceptions.map((e) => [e.code, e.record.field_name]), [['blank_document_currency', 'WAERS']]);
  // D1: never counted on any basis, but the local amount is still known and is taken out of the local control.
  assert.deepEqual(blank.exceptions[0].contributions.map((c) => [c.basis, c.currency]), [['UNVALUED', 'XXX'], ['LOCAL', 'EUR']]);
});

test('I9b: an all-spaces company currency is missing (named); a present but unusable one is malformed', () => {
  assert.throws(() => calculate([raw()], { currency_decimals: {}, company_currencies: { C1: '   ' } }), (error) =>
    error.code === 'company_currency_missing' && error.records[0].company_code === 'C1' && error.records[0].field_name === 'WAERS');
  assert.throws(() => calculate([raw()], { currency_decimals: {}, company_currencies: { C1: 'EU' } }), (error) =>
    error.code === 'malformed_value' && error.records[0].company_code === 'C1' && error.records[0].value === 'EU');
});

test('I10: PO invoice receipts without a same-company header are excluded with controls', () => {
  const { result, exclusions } = calculate([
    raw({ document_key: 'NOHDR', status: undefined, header_company_code: null }),
    raw({ document_key: 'FOREIGN', header_company_code: 'C2' }),
    raw({ document_key: 'GOOD' }),
  ]);
  assert.equal(result.groups[0].row_keys.length, 1);
  assert.deepEqual(exclusions.map((e) => e.count), [1, 1]);
  assert.match(exclusions[0].reason + exclusions[1].reason, /header/);
});

test('I11: empty groups are absent, while present groups that net to zero retain their rows', () => {
  const { result } = calculate([
    vendor({ document_key: 'A', document_amount: '10.00', tax_document: '0.00', local_amount: '10.00', tax_local: '0.00', tax_code: '' }),
    vendor({ document_key: 'B', posting_key: '21', debit_credit: 'S', document_amount: '10.00', tax_document: '0.00', local_amount: '10.00', tax_local: '0.00', tax_code: '' }),
  ]);
  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[0].total, '0.00');
  assert.deepEqual(result.groups[0].row_keys, ['A/001', 'B/001']);
  assert.equal(result.groups.some((g) => g.origin === 'PO'), false);
});

test('canonical calculation rejects duplicate lines and validates exact linked reversals', () => {
  const original = {
    company_code: 'C1', document_key: 'D1', line_key: '001', posting_date: '2026-02-01', origin: 'PO', event_kind: 'INVOICE',
    net_document: '10.00', currency_document: 'EUR', net_local: '10.00', currency_local: 'EUR', reversal_document: '', reversal_line: '',
  };
  const reversal = { ...original, document_key: 'D2', posting_date: '2026-02-02', event_kind: 'REVERSAL', net_document: '-10.00', net_local: '-10.00', reversal_document: 'D1', reversal_line: '001' };
  const result = calculateInvoiced([original, reversal], options);
  assert.equal(result.groups[0].total, '0.00');
  assert.throws(() => calculateInvoiced([original, original], options), /Duplicate/);
  assert.throws(() => calculateInvoiced([original, { ...reversal, net_document: '-9.00' }], options), /exactly negate/);
});

test('posting-date bounds are inclusive after full-ledger reversal and control validation', () => {
  const original = {
    company_code: 'C1', document_key: 'D1', line_key: '001', posting_date: '2026-02-01', origin: 'PO', event_kind: 'INVOICE',
    net_document: '10.00', currency_document: 'EUR', net_local: '10.00', currency_local: 'EUR', reversal_document: '', reversal_line: '',
  };
  const reversal = { ...original, document_key: 'D2', posting_date: '2026-02-02', event_kind: 'REVERSAL', net_document: '-10.00', net_local: '-10.00', reversal_document: 'D1', reversal_line: '001' };
  const scoped = calculateInvoiced([original, reversal], {
    ...options, date_from: '2026-02-02', date_to: '2026-02-02',
    controls: [['DOCUMENT', 'C1', 'EUR', 2, '0.00'], ['LOCAL', 'C1', 'EUR', 2, '0.00']],
  });
  assert.equal(scoped.groups[0].total, '-10.00');
  assert.deepEqual(scoped.groups[0].row_keys, ['D2/001']);
  assert.throws(() => calculateInvoiced([original, reversal], {
    ...options, controls: [['DOCUMENT', 'C1', 'EUR', 2, '1.00']],
  }), /controls differ/);
});

test('decimal totals remain exact beyond JavaScript safe integer precision', () => {
  const row = {
    company_code: 'C1', document_key: 'D1', line_key: '001', posting_date: '2026-02-01', origin: 'PO', event_kind: 'INVOICE',
    net_document: '9999999999999999.99', currency_document: 'EUR', net_local: '9999999999999999.99', currency_local: 'EUR', reversal_document: '', reversal_line: '',
  };
  const penny = { ...row, document_key: 'D2', net_document: '0.01', net_local: '0.01' };
  assert.equal(calculateInvoiced([row, penny], options).groups[0].total, '10000000000000000.00');
  assert.throws(() => calculateInvoiced([{ ...row, net_document: '0.005' }], options), /precision/);
});
