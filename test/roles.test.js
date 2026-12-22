// The four roles (step 2.5, A69), checked on the server: one test per role and route, and a guard so that a
// service added later cannot be left open. Roles come from the app access table (step 2.4); the claims on the
// mocked users are deliberately all-powerful and must count for nothing.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { ROLES, rolesFor } from '../srv/access.ts';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
import { addUser, grant, publishSynthetic, startServer } from './server.js';

// The synthetic paid load's stage controls (same fixtures as paid-service.test.js).
const paidControls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '110.000' },
  { company_code: 'S001', period: '2026-02', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '-110.000' },
  { company_code: 'S001', period: '2026-03', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-04', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 2, total: '1100' },
  { company_code: 'S001', period: '2026-02', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '-1100' },
  { company_code: 'S001', period: '2026-03', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-04', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '0' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '1100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', lines: 1, total: '0.110' },
  { company_code: 'S002', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '2200' },
  { company_code: 'S002', period: '2026-02', basis: 'LOCAL', currency: 'BHD', lines: 1, total: '0.220' },
];
const paidClassControls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '110.000' },
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'NON_CASH_21', lines: 1, total: '11.000' },
  { company_code: 'S001', period: '2026-02', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '-110.000' },
  { company_code: 'S001', period: '2026-03', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'DOWN_PAYMENT', lines: 1, total: '44.000' },
  { company_code: 'S001', period: '2026-04', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'UNCLASSIFIED', lines: 1, total: '200.000' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '1100' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', entry_class: 'NON_CASH_21', lines: 1, total: '110' },
  { company_code: 'S001', period: '2026-02', basis: 'LOCAL', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '-1100' },
  { company_code: 'S001', period: '2026-03', basis: 'LOCAL', currency: 'JPY', entry_class: 'DOWN_PAYMENT', lines: 1, total: '440' },
  { company_code: 'S001', period: '2026-04', basis: 'LOCAL', currency: 'JPY', entry_class: 'UNCLASSIFIED', lines: 1, total: '2000' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '1100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '0.110' },
  { company_code: 'S002', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '2200' },
  { company_code: 'S002', period: '2026-02', basis: 'LOCAL', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '0.220' },
];

const claim = { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'] };
const { db, call, stop } = await startServer(
  { viewer: claim, analyst: claim, technical: claim, admin: claim, stranger: claim }, { access: 'table' });
after(stop);
await publishSynthetic(db);
const paidLoad = await loadSynthetic(db, 'paid');
await buildPaid(db, paidLoad);
const paidStaged = await stagePaid(db, paidLoad, paidControls, paidClassControls);
assert.equal(paidStaged.status, 'checked');
await publishPaid(db, paidStaged.version);
for (const role of ROLES) {
  await addUser(db, role, role);
  await grant(db, role, 'S001');
}
await grant(db, 'stranger', 'S001'); // companies but no row in the access table
// One synthetic run, so the run-log route exists to be checked (its own file has the full tests).
const DIAG_RUN = '50000000-0000-4000-8000-000000000001';
await db.run(cds.ql.INSERT.into('jod.load.Runs').entries({
  run_id: DIAG_RUN, started_at: '2026-12-01T09:00:00.000Z', finished_at: '2026-12-01T10:00:00.000Z',
  requested_by: 'admin', year: '2025', status: 'partial', problem: '',
}));

// Each route: the lowest role that may use it. Add a row here for every route a later step adds.
const ROUTES = [
  ['read the lines', 'invoiced/Lines?companies=all', 'viewer'],
  ['the summary', "invoiced/summary(companies='S001')", 'viewer'],
  ['export', "invoiced/exportLines(companies='S001',format='csv',expected_version=1)", 'viewer'],
  ['the paid lines', 'paid/Lines?companies=S001', 'viewer'],
  ['the paid summary', "paid/summary(companies='S001')", 'viewer'],
  ['the paid export', "paid/exportLines(companies='S001',date_from='2026-02',date_to='2026-02',format='csv',expected_version=1)?$format=json", 'viewer'],
  ['the company picker', 'companies/myCompanies()', 'viewer'],
  ['the audit trail', 'audit/Events', 'admin'],
  ['the rules catalogue', 'rules/catalogue()', 'admin'],
  ['the list of users', 'access-admin/Users', 'admin'], // the two actions are tried in access-admin.test.js
  ['the list of company access', 'access-admin/Companies', 'admin'],
  // Record-level diagnostics (F8): the service floor is DASH_Viewer, but the runtime D5 setting
  // (default technical + admin) is what refuses viewer and analyst with 403 in the handler.
  ['the diagnostics summary', "diagnostics/diagnosticsSummary(companies='S001')", 'technical'],
  ['the measure problems', "diagnostics/measureProblems(run_id='run-1',measure='received',companies='S001')", 'technical'],
  ['the exception report', "diagnostics/exceptionReport(load_id='load-1',companies='S001')", 'technical'],
  ['the exception report download', "diagnostics/exceptionReportCsv(load_id='load-1',companies='S001')", 'technical'],
  ['the run-log download', `diagnostics/runLogCsv(run_id='${DIAG_RUN}',companies='S001')`, 'technical'],
];
const rank = (role) => ROLES.indexOf(role);

for (const [name, path, lowest] of ROUTES) {
  for (const role of ROLES) {
    const allowed = rank(role) >= rank(lowest);
    test(`${name}: ${role} ${allowed ? 'may' : 'may not'}`, async () => {
      const { status } = await call(role, path);
      if (allowed) assert.equal(status, 200, `${role} ${path}`);
      else assert.equal(status, 403, `${role} ${path}`);
    });
  }
  test(`${name}: a person with no row in the access table may not, and nor may someone not signed in`, async () => {
    assert.equal((await call('stranger', path)).status, 403);
    assert.equal((await call(null, path)).status, 401);
  });
}

test('each role includes the roles below it, and only those', () => {
  for (const role of ROLES) {
    const got = rolesFor(role);
    ROLES.forEach((other, index) => {
      const name = `DASH_${other[0].toUpperCase()}${other.slice(1)}`;
      assert.equal(got.includes(name), index <= rank(role), `${role} ${name}`);
    });
  }
});

test('every service the app offers needs one of the four roles', () => {
  const ours = new Set(ROLES.map((role) => `DASH_${role[0].toUpperCase()}${role.slice(1)}`));
  const services = Object.entries(cds.model.definitions).filter(([name, def]) =>
    def.kind === 'service' && !name.startsWith('cds.') && !name.startsWith('sap.'));
  assert.ok(services.length >= 3, 'the app has its services');
  for (const [name, def] of services) {
    const required = [].concat(def['@requires'] ?? []);
    assert.ok(required.length > 0 && required.every((role) => ours.has(role)),
      `${name} needs @requires with one of ${[...ours].join(', ')}, has ${JSON.stringify(def['@requires'])}`);
  }
});
