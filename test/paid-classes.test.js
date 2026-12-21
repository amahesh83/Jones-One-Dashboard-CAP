import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPaidRow, paidRowSign } from '../srv/measures/paid.ts';

const base = {
  company_code: 'S001',
  payment_key: '1500000001',
  line_key: '001',
  payment_date: '2026-01-15',
  document_type: 'ZP',
  posting_key: '25',
  debit_credit: 'S',
  entry_type: 'CASH_PAYMENT',
  reversal: 'N',
  gross_document: '100.000',
  currency_document: 'BHD',
  gross_local: '100.000',
  currency_local: 'BHD',
};

function row(overrides = {}) {
  return { ...base, ...overrides };
}

function assertClass(input, entryClass, sign) {
  assert.equal(classifyPaidRow(input), entryClass);
  assert.equal(paidRowSign(input, entryClass), sign);
}

test('ZR document type is not counted today, even with posting key 21', () => {
  assert.equal(classifyPaidRow(row({ document_type: 'ZR', entry_type: 'CASH_PAYMENT', posting_key: '25' })), undefined);
  assert.equal(classifyPaidRow(row({ document_type: 'ZR', entry_type: 'CLEARING', posting_key: '21' })), undefined);
});

test('DOWN_PAYMENT_REQUEST entry is not counted today, even with posting key 21', () => {
  assert.equal(classifyPaidRow(row({ entry_type: 'DOWN_PAYMENT_REQUEST', document_type: 'ZP' })), undefined);
  assert.equal(classifyPaidRow(row({ entry_type: 'DOWN_PAYMENT_REQUEST', document_type: 'ZP', posting_key: '21' })), undefined);
});

test('DOWN_PAYMENT entry on a ZP or KZ document is DOWN_PAYMENT today', () => {
  assertClass(row({ entry_type: 'DOWN_PAYMENT', document_type: 'ZP', posting_key: '29' }), 'DOWN_PAYMENT', 1);
  assertClass(row({ entry_type: 'DOWN_PAYMENT', document_type: 'KZ', posting_key: '29' }), 'DOWN_PAYMENT', 1);
});

test('DOWN_PAYMENT entry on a non-ZP/KZ document is not counted today', () => {
  assert.equal(classifyPaidRow(row({ entry_type: 'DOWN_PAYMENT', document_type: 'AB', posting_key: '29' })), undefined);
});

test('CASH_PAYMENT entry on a ZP or KZ document is VENDOR_PAYMENT today', () => {
  assertClass(row({ entry_type: 'CASH_PAYMENT', document_type: 'ZP' }), 'VENDOR_PAYMENT', 1);
  assertClass(row({ entry_type: 'CASH_PAYMENT', document_type: 'KZ' }), 'VENDOR_PAYMENT', 1);
});

test('CASH_PAYMENT entry on a non-ZP/KZ document is not counted today', () => {
  assert.equal(classifyPaidRow(row({ entry_type: 'CASH_PAYMENT', document_type: 'AB' })), undefined);
});

test('posting key 21 is NON_CASH_21 today on non-ZR documents for CREDIT_OFFSET, CASH_PAYMENT and CLEARING entries', () => {
  for (const document_type of ['AB', 'ZP', 'KZ', 'SA']) {
    for (const entry_type of ['CREDIT_OFFSET', 'CASH_PAYMENT', 'CLEARING']) {
      const debit = row({ document_type, entry_type, posting_key: '21', debit_credit: 'S' });
      assertClass(debit, 'NON_CASH_21', 1);
      const credit = { ...debit, debit_credit: 'H' };
      assertClass(credit, 'NON_CASH_21', -1);
    }
  }
});

test('CLEARING entry is UNCLASSIFIED today with credit plus and debit minus', () => {
  assertClass(row({ entry_type: 'CLEARING', document_type: 'AB', posting_key: '31', debit_credit: 'S' }), 'UNCLASSIFIED', -1);
  assertClass(row({ entry_type: 'CLEARING', document_type: 'AB', posting_key: '31', debit_credit: 'H' }), 'UNCLASSIFIED', 1);
});

// Candidate pattern (#58): a clearing row with a special-G/L-like shape. The row contract has no
// UMSKZ field, so posting key 39 (down-payment special G/L) on a clearing row stands in for it.
test('clearing row with a special-G/L-like shape is UNCLASSIFIED today (reference skips special G/L lines - #58)', () => {
  assertClass(row({ entry_type: 'CLEARING', document_type: 'AB', posting_key: '39', debit_credit: 'S' }), 'UNCLASSIFIED', -1);
});

// Candidate pattern (#58): a clearing row that is the clearing document's own line. The row contract
// has no clearing-document key, so a ZP document's own cash-line shape in the clearing path stands in.
test('clearing row on a ZP document is UNCLASSIFIED today (reference skips the clearing document\'s own line - #58)', () => {
  assertClass(row({ entry_type: 'CLEARING', document_type: 'ZP', posting_key: '25', debit_credit: 'H' }), 'UNCLASSIFIED', 1);
});

// Candidate pattern (#58): reversed payment row (reversal Y) for VENDOR_PAYMENT. The row contract
// carries the reversal flag directly (no reversal-pair link), so a ZP cash-payment row with
// reversal Y stands in for a vendor reversal; the reference emits a negative VENDOR_PAYMENT event too.
test('reversed ZP cash-payment row is VENDOR_PAYMENT with sign -1 today (same negative sign as the reference vendor reversal - #58)', () => {
  assertClass(row({ entry_type: 'CASH_PAYMENT', document_type: 'ZP', reversal: 'Y' }), 'VENDOR_PAYMENT', -1);
});

// Candidate pattern (#58): reversed payment row (reversal Y) for UNCLASSIFIED.
test('reversed clearing row is UNCLASSIFIED with sign from debit/credit today (reference skips reversed-payment clearings - #58)', () => {
  assertClass(row({ entry_type: 'CLEARING', document_type: 'AB', posting_key: '31', debit_credit: 'S', reversal: 'Y' }), 'UNCLASSIFIED', -1);
  assertClass(row({ entry_type: 'CLEARING', document_type: 'AB', posting_key: '31', debit_credit: 'H', reversal: 'Y' }), 'UNCLASSIFIED', 1);
});

// Candidate pattern (#58): key-21 row on a non-ZP/KZ document / different currency shape.
test('key-21 row on a non-ZP/KZ document or in another currency is NON_CASH_21 today (reference limits ZP/KZ clearing key 21 to the cash line\'s currency - #58)', () => {
  assertClass(row({ entry_type: 'CLEARING', document_type: 'AB', posting_key: '21', debit_credit: 'S' }), 'NON_CASH_21', 1);
  assertClass(row({
    entry_type: 'CLEARING',
    document_type: 'ZP',
    posting_key: '21',
    currency_document: 'USD',
    currency_local: 'BHD',
    debit_credit: 'H',
  }), 'NON_CASH_21', -1);
});
