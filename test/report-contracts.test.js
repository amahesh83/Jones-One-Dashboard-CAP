// Pure money, scope, coverage, version and query contracts for the Jones One
// redesign. No database, service, browser or screen is involved.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GROUP_EUR,
  MONEY_BASES,
  RESULT_STATES,
  authorisedScopeTotal,
  canonicalCompanyCodes,
  classifyError,
  companyMatches,
  countByCurrency,
  coverageOf,
  formatCompactMoney,
  formatExactMoney,
  isGenuineZero,
  normalizeScopeView,
  parseExactDecimal,
  requestKey,
  rowsVersionState,
  scopeKey,
  summaryStatus,
  validIsoDate,
  versionsMatch,
} from '../app/dashboard/contracts.js';

test('money bases are Document and Local on the client; Group EUR is converted by the server, never in the browser', () => {
  assert.deepEqual([...MONEY_BASES], ['DOCUMENT', 'LOCAL']);
  assert.equal(GROUP_EUR.code, 'GROUP_EUR_SERVER_CONVERTED');
  assert.match(GROUP_EUR.reason, /Group EUR is converted by the server where a report has it/);
  assert.match(GROUP_EUR.reason, /never converted or combined in the browser/);
  assert.doesNotMatch(GROUP_EUR.reason, /unavailable|no approved/i);
});

test('exact decimal strings keep their scale and sign; numbers, exponents and gaps return null', () => {
  assert.deepEqual(parseExactDecimal('12.50'), { negative: false, magnitude: 1250n, scale: 2 });
  assert.deepEqual(parseExactDecimal('-0.004'), { negative: true, magnitude: 4n, scale: 3 });
  assert.deepEqual(parseExactDecimal('-0.00'), { negative: false, magnitude: 0n, scale: 2 });
  assert.deepEqual(parseExactDecimal('000123.4500'), { negative: false, magnitude: 1234500n, scale: 4 });
  for (const input of [null, undefined, '', 'abc', 12, 12.5, '1e3', '1,234', ' 1.00', '1.', '.5', '+1']) {
    assert.equal(parseExactDecimal(input), null, String(input));
  }
  assert.equal(isGenuineZero('0.000'), true);
  assert.equal(isGenuineZero('-0.00'), true);
  assert.equal(isGenuineZero('0.001'), false);
  assert.equal(isGenuineZero(null), false);
});

test('exact formatting preserves trailing decimals and signs; grouping is display-only', () => {
  assert.equal(formatExactMoney('1234567.8900'), '1234567.8900');
  assert.equal(formatExactMoney('-1234567.8900', { group: true }), '-1,234,567.8900');
  assert.equal(formatExactMoney('100', { group: true }), '100');
  assert.equal(formatExactMoney('-0.00'), '0.00');
  assert.equal(formatExactMoney('0.250'), '0.250');
  assert.equal(formatExactMoney('999999999999999999999999.999999'), '999999999999999999999999.999999');
  assert.equal(formatExactMoney(12.5), null);
  assert.equal(formatExactMoney('not money'), null);
});

test('compact labels round half-up with BigInt and never turn a small signed value into zero', () => {
  assert.equal(formatCompactMoney('999994.995'), '999.99k');
  assert.equal(formatCompactMoney('999995'), '1.00m');
  assert.equal(formatCompactMoney('1234.5'), '1.23k');
  assert.equal(formatCompactMoney('-1500000'), '-1.50m');
  assert.equal(formatCompactMoney('0'), '0.00');
  assert.equal(formatCompactMoney('0.00'), '0.00');
  // Non-zero values smaller than half a cent keep their exact string.
  assert.equal(formatCompactMoney('0.004'), '0.004');
  assert.equal(formatCompactMoney('-0.004'), '-0.004');
  assert.equal(formatCompactMoney('12.50'), '12.50');
  assert.equal(formatCompactMoney('10.125'), '10.13');
  assert.equal(formatCompactMoney(null), null);
});

test('canonical company codes trim, upper-case, dedupe, sort and reject malformed codes', () => {
  assert.deepEqual(canonicalCompanyCodes('s002, S001,s002, TOOLONG, bad-code, ,'), ['S001', 'S002']);
  assert.deepEqual(canonicalCompanyCodes(['IE01', 'AE01', 'IE01', 7, null]), ['AE01', 'IE01']);
  assert.deepEqual(canonicalCompanyCodes('all'), []);
  assert.deepEqual(canonicalCompanyCodes(''), []);
  assert.deepEqual(canonicalCompanyCodes(null), []);
});

test('normalized scope keeps paired valid dates only and never sends unsupported values', () => {
  assert.equal(validIsoDate('2026-02-29'), false);
  assert.equal(validIsoDate('2024-02-29'), true);
  assert.equal(validIsoDate('2026-2-3'), false);
  assert.deepEqual(normalizeScopeView({
    companies: 's002,s001,S002', from: '2026-01-01', to: '2026-01-31', currency: 'document',
  }), { companies: 'S001,S002', from: '2026-01-01', to: '2026-01-31', currency: 'document' });
  assert.deepEqual(normalizeScopeView({ companies: 'all', currency: 'group-eur' }),
    { companies: 'all', from: '', to: '', currency: 'company' });
  // Half, reversed, impossible or malformed ranges are cleared, not forwarded.
  for (const view of [
    { companies: 'S001', from: '2026-01-01', to: '' },
    { companies: 'S001', from: '', to: '2026-01-31' },
    { companies: 'S001', from: '2026-02-01', to: '2026-01-31' },
    { companies: 'S001', from: '2026-02-30', to: '2026-03-01' },
  ]) {
    assert.deepEqual(normalizeScopeView(view), { companies: 'S001', from: '', to: '', currency: 'company' }, JSON.stringify(view));
  }
  assert.equal(normalizeScopeView({ companies: '' }), null);
  assert.equal(normalizeScopeView({ companies: 'bad-code' }), null);
  assert.equal(normalizeScopeView(null), null);
});

test('scope and request identity include scope, authorisation, filters, sort, paging and version', () => {
  assert.equal(scopeKey({ companies: 'S002,S001', from: '2026-01-01', to: '2026-01-02' }),
    'S001,S002|2026-01-01|2026-01-02|company');
  assert.equal(scopeKey(null), 'none');
  const base = {
    authorisation: ['DASH_Viewer', 'USER-A'], view: { companies: 'S001,S002' }, source: 'invoiced/Lines',
    basis: 'DOCUMENT', currency: 'BHD', filters: { company_code: 'S001', origin: 'PO' },
    sort: { field: 'posting_date', direction: 'desc' }, page: 2, version: 41,
  };
  const same = { ...base, authorisation: ['USER-A', 'DASH_Viewer'], view: { companies: 's002, s001' },
    filters: { origin: 'PO', company_code: 'S001', ignored: '' } };
  assert.equal(requestKey(base), requestKey(same));
  for (const change of [
    { authorisation: ['DASH_Admin'] },
    { view: { companies: 'S001' } },
    { basis: 'LOCAL' },
    { currency: 'JPY' },
    { filters: { origin: 'NON_PO' } },
    { sort: { field: 'posting_date', direction: 'asc' } },
    { page: 3 },
    { version: 42 },
  ]) {
    assert.notEqual(requestKey(base), requestKey({ ...base, ...change }), JSON.stringify(change));
  }
});

test('company picker search matches code, readable name and ISO currency', () => {
  const company = { code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' };
  for (const query of ['', 's001', 'synthetic', '01', 'jpy', 'JP']) {
    assert.equal(companyMatches(company, query), true, query);
  }
  for (const query of ['S002', 'EUR', 'no such']) {
    assert.equal(companyMatches(company, query), false, query);
  }
  assert.equal(companyMatches(company, null), true);
  assert.equal(companyMatches(null, 'x'), false);
});

test('prospective ISO counts include withheld currency separately and are sorted', () => {
  const companies = [
    { code: 'S001', currency: 'JPY' }, { code: 'S003', currency: 'EUR' },
    { code: 'S004', currency: 'EUR' }, { code: 'S005', currency: null }, { code: 'S006', currency: 'eur' },
  ];
  assert.deepEqual(countByCurrency(companies), [
    { currency: 'EUR', count: 3 }, { currency: 'JPY', count: 1 }, { currency: 'UNSPECIFIED', count: 1 },
  ]);
  assert.deepEqual(countByCurrency([]), []);
});

test('coverage reports n of N for selected companies and never invents a total for all', () => {
  assert.deepEqual(coverageOf({ requested: 'S001,S002,S003', notPublished: ['S002', 'OTHER'] }), {
    scope: 'selected', total: 3, reported: 2, missing: ['S002'], missingCount: 1,
    partial: true, complete: false, known: true,
  });
  assert.deepEqual(coverageOf({ requested: 'S001', notPublished: [] }), {
    scope: 'selected', total: 1, reported: 1, missing: [], missingCount: 0,
    partial: false, complete: true, known: true,
  });
  assert.deepEqual(coverageOf({ requested: 'all', notPublished: ['S002'] }), {
    scope: 'all', total: null, reported: null, missing: ['S002'], missingCount: 1,
    partial: true, complete: false, known: false,
  });
  assert.deepEqual(coverageOf({ requested: 'all', published: ['S001', 'S002'], notPublished: [] }), {
    scope: 'all', total: 2, reported: 2, missing: [], missingCount: 0,
    partial: false, complete: true, known: true,
  });
});

test('error classification distinguishes every required state and recovery action', () => {
  const cases = [
    [{ status: 401 }, RESULT_STATES.UNAUTHENTICATED, 'sign-in', false, false],
    [{ status: 403, message: 'secret detail' }, RESULT_STATES.ACCESS_DENIED, 'none', false, false],
    [{ status: 409, code: 'VersionChanged' }, RESULT_STATES.STALE, 'refresh', false, true],
    [{ status: 424, code: 'SourceNotPublished' }, RESULT_STATES.NOT_PUBLISHED, 'none', false, false],
    [{ status: 400, message: 'bad date' }, RESULT_STATES.INVALID_FILTER, 'change-filter', false, false],
    [{ status: 422, code: 'TooManyRows' }, RESULT_STATES.EXCESSIVE_ROWS, 'narrow-scope', false, false],
    [{ status: 503 }, RESULT_STATES.RETRYABLE_ERROR, 'retry', true, false],
    [{ name: 'TypeError', message: 'Failed to fetch' }, RESULT_STATES.RETRYABLE_ERROR, 'retry', true, false],
    [{ message: 'Unexpected shape' }, RESULT_STATES.ERROR, 'retry', false, false],
  ];
  for (const [error, state, action, retryable, holdsLastGood] of cases) {
    const result = classifyError(error);
    assert.equal(result.state, state, JSON.stringify(error));
    assert.equal(result.action, action, JSON.stringify(error));
    assert.equal(result.retryable, retryable, JSON.stringify(error));
    assert.equal(result.holdsLastGood, holdsLastGood, JSON.stringify(error));
  }
  const denied = classifyError({ status: 403, message: 'secret detail' });
  assert.doesNotMatch(denied.message, /secret detail/);
  assert.equal(denied.code, null);
});

test('summary status maps readiness and distinguishes genuine zero, no activity and wrong period', () => {
  const base = { version: 7, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [] };
  assert.equal(summaryStatus({ ...base, readiness: 'ready', totals: [{ total: '10.000' }] }).state, RESULT_STATES.READY);
  const zero = summaryStatus({ ...base, readiness: 'ready', totals: [{ total: '0.000' }] });
  assert.equal(zero.state, RESULT_STATES.VALID_ZERO);
  assert.equal(zero.genuineZero, true);
  assert.equal(summaryStatus({ ...base, readiness: 'no-data', totals: [] }).state, RESULT_STATES.NO_ACTIVITY);
  assert.equal(summaryStatus({ ...base, readiness: 'ready', totals: [] }).state, RESULT_STATES.NO_ACTIVITY);
  assert.equal(summaryStatus({ ...base, readiness: 'partial', totals: [] }).state, RESULT_STATES.INCOMPLETE_COVERAGE);
  assert.equal(summaryStatus({ ...base, readiness: 'wrong-period', totals: [] }).state, RESULT_STATES.OUTSIDE_PERIOD);
  const withMissing = summaryStatus({ ...base, readiness: 'ready', totals: [{ total: '1' }], not_published: ['S002'] });
  assert.deepEqual(withMissing.notPublished, ['S002']);
  assert.equal(withMissing.version, 7);
  assert.equal(summaryStatus({ readiness: 'bogus' }).state, RESULT_STATES.ERROR);
  assert.equal(summaryStatus(null).state, RESULT_STATES.ERROR);
});

test('version pinning withholds mixed, unexpected or unversioned rows', () => {
  assert.equal(versionsMatch(null, 1), true);
  assert.equal(versionsMatch('41', 41), true);
  assert.equal(versionsMatch(41, 42), false);
  assert.deepEqual(rowsVersionState([], 41), {
    state: RESULT_STATES.NO_MATCH, version: 41, versions: [], rows: [],
  });
  const ok = rowsVersionState([{ version: 41, id: 1 }, { version: 41, id: 2 }], 41);
  assert.equal(ok.state, RESULT_STATES.READY);
  assert.equal(ok.version, 41);
  assert.equal(ok.rows.length, 2);
  for (const result of [
    rowsVersionState([{ version: 41 }, { version: 42 }], 41),
    rowsVersionState([{ version: 42 }], 41),
    rowsVersionState([{ version: null }], 41),
    rowsVersionState([{ version: 41 }], 42),
  ]) {
    assert.equal(result.state, RESULT_STATES.STALE);
    assert.deepEqual(result.rows, []);
    assert.equal(result.version, null);
  }
});

test('a same-currency group total is shown only from an explicit server scope and grain', () => {
  const noTotal = authorisedScopeTotal({ scopeTotals: [] }, { basis: 'LOCAL', currency: 'EUR' });
  assert.equal(noTotal.available, false);
  assert.match(noTotal.reason, /No server-authorised same-currency total/);
  // Company rows are never accepted as a browser-side total.
  assert.equal(authorisedScopeTotal({ amounts: [{ amount: '100.00' }, { amount: '200.00' }] },
    { basis: 'LOCAL', currency: 'EUR' }).available, false);
  const explicit = {
    scopeTotals: [{
      scope: 'selected-companies', grain: 'company-additive', basis: 'LOCAL', currency: 'EUR',
      total: '300.00', companies: ['S004', 'S003'], reported: 2, totalCompanies: 2, partial: false,
    }],
  };
  assert.deepEqual(authorisedScopeTotal(explicit, { basis: 'LOCAL', currency: 'EUR' }), {
    available: true, total: '300.00', basis: 'LOCAL', currency: 'EUR',
    scope: 'selected-companies', grain: 'company-additive',
    companies: ['S003', 'S004'], reported: 2, totalCompanies: 2, partial: false,
  });
  assert.equal(authorisedScopeTotal(explicit, { basis: 'LOCAL', currency: 'USD' }).available, false);
  assert.equal(authorisedScopeTotal(explicit, { basis: 'DOCUMENT', currency: 'EUR' }).available, false);
  assert.equal(authorisedScopeTotal(explicit, { basis: 'GROUP', currency: 'EUR' }).available, false);
  assert.equal(authorisedScopeTotal({
    scopeTotals: [{ ...explicit.scopeTotals[0], total: '300 as text' }],
  }, { basis: 'LOCAL', currency: 'EUR' }).available, false);
  assert.equal(authorisedScopeTotal({
    scopeTotals: [{ ...explicit.scopeTotals[0], total: 300 }],
  }, { basis: 'LOCAL', currency: 'EUR' }).available, false);
});
