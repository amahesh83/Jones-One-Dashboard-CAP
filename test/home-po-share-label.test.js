// AUD-10: the ring's share counts invoice lines, not value, and its label says so.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInvoiceMixModel } from '../app/dashboard/home-company-first.js';

const total = (origin, lines, amount) => ({
  company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin, total: amount, lines,
});

test('the ring label says the share is of lines, not of value', () => {
  // One line carries nearly all the value: a share of value would be far from the share of lines.
  const model = buildInvoiceMixModel({
    invoicedState: { loading: false, error: null, data: {
      readiness: 'ready', version: 1, not_published: [],
      totals: [total('PO', 1, '999999.00'), total('NON_PO', 3, '1.00')],
    } },
    companies: [{ code: 'S001' }],
  });
  assert.equal(model.centerLabel, 'of lines');
  assert.equal(model.counts.po, '1');
  assert.equal(model.denominator, '4');
});
