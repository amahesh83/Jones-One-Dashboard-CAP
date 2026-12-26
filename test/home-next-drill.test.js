// Home month drill contract in company currency and in Group EUR, and the Open Commitment key date on Home.
// Synthetic only; all figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { invoicedDrillHash } from '../app/dashboard/home-company-first.js';
import { invoicedMonthDrillHash } from '../app/dashboard/home-next/drill.js';
import { HOME_FIGURES, figureView } from '../app/dashboard/home-next/model.js';
import { eurSliceExpectation } from '../app/dashboard/pages/invoiced/view.js';
import { parseSlice } from '../app/dashboard/report-slice.js';
import { parseHash } from '../app/dashboard/router.js';

test('a Group EUR month link carries company, month, EUR view, rate type and version', () => {
  const hash = invoicedMonthDrillHash({
    company: 'T001', month: '2025-02', currency: 'EUR', eur: true, rateType: 'EURX', version: 41,
  });
  assert.equal(decodeURIComponent(hash),
    '#/report/invoiced/rows?slice=month=2025-02;company=T001;rateType=EURX;version=41&currency=EUR');
  const route = parseHash(hash);
  assert.deepEqual([route.name, route.id, route.tab], ['report', 'invoiced', 'rows']);
  assert.equal(route.slice, 'month=2025-02;company=T001;rateType=EURX;version=41');
  // The general slice parser keeps the standard keys and leaves the drill's pins for the page to enforce.
  assert.deepEqual(parseSlice(route.slice), { month: '2025-02', company: 'T001' });
  assert.deepEqual(eurSliceExpectation(route.slice), { rateType: 'EURX', version: 41 });
  assert.equal(hash.includes('currency=EUR'), true, 'the EUR view is part of the link itself');
});

test('a Group EUR month link is refused when its rate type or version is missing or invalid', () => {
  const base = { company: 'T001', month: '2025-02', eur: true, rateType: 'EURX', version: 41 };
  assert.equal(invoicedMonthDrillHash({ ...base, rateType: '' }), null);
  assert.equal(invoicedMonthDrillHash({ ...base, rateType: 'BAD' }), null);
  assert.equal(invoicedMonthDrillHash({ ...base, version: null }), null);
  assert.equal(invoicedMonthDrillHash({ ...base, version: 0 }), null);
  assert.equal(invoicedMonthDrillHash({ ...base, version: '41' }), null);
  assert.equal(invoicedMonthDrillHash({ ...base, month: '2025-13' }), null);
  assert.equal(invoicedMonthDrillHash({ ...base, company: 'Not A Company' }), null);
});

test('a group month link without one company still carries the EUR view, rate type and version', () => {
  const hash = invoicedMonthDrillHash({ month: '2025-03', eur: true, rateType: 'M', version: 7 });
  assert.equal(decodeURIComponent(hash),
    '#/report/invoiced/rows?slice=month=2025-03;rateType=M;version=7&currency=EUR');
  assert.deepEqual(parseSlice(parseHash(hash).slice), { month: '2025-03' });
});

test('a company currency month link stays the existing local-currency drill', () => {
  const hash = invoicedMonthDrillHash({ company: 'T001', month: '2025-02', currency: 'DKK' });
  assert.equal(hash, invoicedDrillHash({ company: 'T001', month: '2025-02', basis: 'LOCAL', currency: 'DKK' }));
  assert.equal(eurSliceExpectation('month=2025-02;company=T001'), null);
  assert.deepEqual(eurSliceExpectation('month=2025-02;company=T001;rateType=EURX;version=41'),
    { rateType: 'EURX', version: 41 });
  assert.equal(eurSliceExpectation('rateType=BAD;version=0'), null);
  assert.equal(eurSliceExpectation(null), null);
});

test('the Open Commitment figure carries the server key_date and never invents one', () => {
  const codes = ['T001'];
  const loaded = (extra) => ({ loading: false, error: null, data: { version: 7, totals: [], ...extra } });
  const withDate = figureView(loaded({ key_date: '2025-12-31' }), codes);
  assert.equal(withDate.keyDate, '2025-12-31');
  assert.equal(withDate.version, 7);
  assert.equal(figureView(loaded({}), codes).keyDate, null);
  const open = HOME_FIGURES.find((figure) => figure.key === 'open');
  assert.equal(open.dates, 'Key date');
  assert.equal(HOME_FIGURES.find((figure) => figure.key === 'invoiced').dates, 'Posting dates');
  assert.equal(HOME_FIGURES.find((figure) => figure.key === 'paid').dates, 'Event month');
  assert.equal(HOME_FIGURES.find((figure) => figure.key === 'committed').dates, 'PO document date');
});
