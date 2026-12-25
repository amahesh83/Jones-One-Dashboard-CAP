// What an administrator is told about group currency EUR before changing the rate type: the states of the live reports
// for each rate type and the missing rates. Made-up versions, states and gaps only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { startServer } from './server.js';

const { db, call, stop } = await startServer({ alice: { roles: ['DASH_Viewer'] }, root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
after(stop);
const { INSERT, SELECT } = cds.ql;
const read = (user) => call(user, 'settings/eurStatus()');

const version = (measure, number, load_id) => ({ measure, version: number, load_id, status: 'checked', problem: '',
  staged_at: '2026-01-01T00:00:00.000Z' });
const state = (measure, number, rate_type, value, reason = '') => ({ measure, version: number, rate_type, state: value, reason });
const gap = (load_id, measure, rate_type, company_code, month, currency, lines, reason = 'no_rate', first_rate = null) =>
  ({ load_id, measure, rate_type, company_code, month, currency, reason, first_rate, lines, amount: '1' });

test('administrators only', async () => {
  assert.equal((await read('alice')).status, 403);
  const { status, body } = await read('root');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.rate_type, body.reports, body.missing], ['EURX', [], []]);
  assert.deepEqual(body.rate_types.map((row) => [row.rate_type, row.ready, row.incomplete, row.failed]),
    [['EURX', 0, 0, 0], ['M', 0, 0, 0], ['P', 0, 0, 0]]);
});

test('the live versions only, each state counted once and each gap once', async () => {
  // Invoiced and Fiscal periods are built from one load; Paid from another. Version 1 of Invoiced is no longer live.
  await db.run(INSERT.into('jod.mart.Versions').entries([version('invoiced', 1, 'old'), version('invoiced', 2, 'one'),
    version('fiscal-periods', 1, 'one'), version('paid', 1, 'two'), version('lifecycle', 1, 'two')]));
  await db.run(INSERT.into('jod.mart.Active').entries([['invoiced', 2], ['fiscal-periods', 1], ['paid', 1], ['lifecycle', 1]]
    .map(([measure, number]) => ({ measure, version: number, changed_at: '2026-01-01T00:00:00.000Z' }))));
  await db.run(INSERT.into('jod.mart.EurStatus').entries([
    state('invoiced', 1, 'M', 'failed', 'check E3'),
    state('invoiced', 2, 'EURX', 'ready'), state('invoiced', 2, 'M', 'incomplete', '3 lines without a rate'),
    state('fiscal-periods', 1, 'EURX', 'ready'), state('fiscal-periods', 1, 'M', 'incomplete', '3 lines without a rate'),
    state('paid', 1, 'EURX', 'ready'), state('paid', 1, 'M', 'incomplete', '2 lines without a rate'),
    state('paid', 1, 'P', 'failed', 'check E3'),
    // Lifecycle was built without EUR: no state, so it is in no count.
  ]));
  await db.run(INSERT.into('jod.core.EurGaps').entries([
    gap('old', 'invoiced', 'M', 'S009', '2025-01', 'XXX', 99),
    gap('one', 'invoiced', 'M', 'S001', '2026-01', 'BHD', 2), gap('one', 'invoiced', 'M', 'S002', '2026-03', 'BHD', 1),
    gap('two', 'paid', 'M', 'S001', '2025-12', 'BHD', 2, 'no_rate'),
    gap('two', 'paid', 'M', 'S003', '2026-02', 'JPY', 4, 'first_rate_later', '2026-03-01'),
  ]));
  const { status, body } = await read('root');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.rate_types.map((row) => [row.rate_type, row.ready, row.incomplete, row.failed]),
    [['EURX', 3, 0, 0], ['M', 0, 3, 0], ['P', 0, 0, 1]]);
  assert.deepEqual(body.reports.filter((row) => row.state === 'failed'),
    [{ report: 'paid', rate_type: 'P', state: 'failed', reason: 'check E3' }]);
  assert.deepEqual(body.missing.map((row) => [row.rate_type, row.currency, row.reason, row.first_month, row.last_month,
    row.first_rate, row.reports, row.companies, row.lines]), [
    ['M', 'BHD', 'no_rate', '2025-12', '2026-03', null, ['fiscal-periods', 'invoiced', 'paid'], ['S001', 'S002'], 5],
    ['M', 'JPY', 'first_rate_later', '2026-02', '2026-02', '2026-03-01', ['paid'], ['S003'], 4],
  ]);
  assert.ok((await db.run(SELECT.from('jod.audit.Events').where({ subject: 'SettingsService.eurStatus' }))).length,
    'the read is recorded');
});
