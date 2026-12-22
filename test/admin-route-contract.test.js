// Admin route and permission contract (Wave 0 / Wave 1, tests only).
// Pins the approved Administration Centre contract: #/admin landing, existing
// admin routes and alias, existing registry entries/permissions, and the
// fail-closed role gate. It does not assert the absence of proposed guarded
// ids (rule-review, rule-history, coverage) or that #/admin redirects to a
// first page, so later shell/admin-home and guarded-route PRs stay compatible.
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { buildHash, canonicalAdminId, parseHash } from '../app/dashboard/router.js';
import { entries, entryFor, resolveAlias } from '../app/dashboard/registry.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDir, '..');

// admin.jsx is a JSX module. Bundle it with the repo's existing esbuild test
// pattern (see test/company-first-components.test.js) and load the pure gates.
function loadAdminHelpers() {
  const entry = `
    import { adminPageAllowed, permittedAdminPages } from './app/dashboard/admin.jsx';
    export { adminPageAllowed, permittedAdminPages };
  `;
  const built = buildSync({
    stdin: {
      contents: entry,
      resolveDir: projectRoot,
      loader: 'js',
      sourcefile: 'admin-route-contract-test.js',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
    logLevel: 'silent',
  });
  const filename = path.join(testDir, '__admin_route_contract_test__.cjs');
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(testDir);
  mod._compile(built.outputFiles[0].text, filename);
  return mod.exports;
}

const { adminPageAllowed, permittedAdminPages } = loadAdminHelpers();

const EXISTING_ADMIN = {
  'data-feeds': { roles: ['DASH_Technical', 'DASH_Admin'], aliases: [] },
  snapshots: { roles: ['DASH_Admin'], aliases: [] },
  'admin-settings': { roles: ['DASH_Admin'], aliases: ['#/admin/settings-admin'] },
  'users-access': { roles: ['DASH_Admin'], aliases: [] },
};

const sorted = (values) => [...values].sort();

test('admin hashes round-trip for the landing and existing admin pages', () => {
  const cases = [
    ['#/admin', { name: 'admin', id: null }],
    ['#/admin/data-feeds', { name: 'admin', id: 'data-feeds' }],
    ['#/admin/snapshots', { name: 'admin', id: 'snapshots' }],
    ['#/admin/admin-settings', { name: 'admin', id: 'admin-settings' }],
    ['#/admin/users-access', { name: 'admin', id: 'users-access' }],
  ];
  for (const [hash, route] of cases) {
    assert.deepEqual(parseHash(hash), route, hash);
    assert.equal(buildHash(route), hash, hash);
    assert.deepEqual(parseHash(buildHash(route)), route, hash);
  }
});

test('settings-admin is a canonicalising alias of admin-settings', () => {
  assert.equal(canonicalAdminId('settings-admin'), 'admin-settings');
  assert.equal(canonicalAdminId('admin-settings'), 'admin-settings');
  assert.equal(canonicalAdminId('data-feeds'), 'data-feeds');
  assert.equal(canonicalAdminId('some-future-id'), 'some-future-id');
  assert.equal(canonicalAdminId(null), null);
  assert.equal(canonicalAdminId(undefined), undefined);

  assert.deepEqual(parseHash('#/admin/settings-admin'), { name: 'admin', id: 'admin-settings' });
  assert.equal(buildHash({ name: 'admin', id: 'settings-admin' }), '#/admin/admin-settings');
  assert.deepEqual(parseHash(buildHash({ name: 'admin', id: 'settings-admin' })),
    { name: 'admin', id: 'admin-settings' });
});

test('the four existing admin registry entries have kind admin, #/admin paths and preserved roles', () => {
  for (const [id, expected] of Object.entries(EXISTING_ADMIN)) {
    const entry = entryFor(id);
    assert.ok(entry, `${id}: registry entry exists`);
    assert.equal(entry.kind, 'admin', `${id}: kind admin`);
    assert.equal(entry.path, `#/admin/${id}`, `${id}: admin path`);
    assert.deepEqual(sorted(entry.roles), sorted(expected.roles), `${id}: roles preserved`);
    assert.deepEqual(entry.aliases, expected.aliases, `${id}: aliases preserved`);
  }
  const adminSettings = entryFor('admin-settings');
  assert.ok(adminSettings.aliases.includes('#/admin/settings-admin'),
    'admin-settings keeps the legacy settings-admin alias');
  assert.equal(resolveAlias('#/admin/settings-admin'), adminSettings,
    'legacy path resolves to the canonical admin-settings entry');
  assert.equal(entries.filter((entry) => entry.id === 'admin-settings').length, 1,
    'one canonical admin-settings entry');

  const adminIds = entries.filter((entry) => entry.kind === 'admin').map((entry) => entry.id);
  for (const id of Object.keys(EXISTING_ADMIN)) {
    assert.ok(adminIds.includes(id), `${id}: remains a registered admin page`);
  }
});

test('data-feeds is allowed for Technical or Admin, and other existing admin pages are Admin only', () => {
  for (const roles of [
    ['DASH_Technical'], ['DASH_Admin'], ['DASH_Viewer', 'DASH_Technical'],
    ['DASH_Technical', 'DASH_Admin'],
  ]) {
    assert.equal(adminPageAllowed('data-feeds', roles), true, `data-feeds ${roles.join('+')}`);
  }
  for (const roles of [
    ['DASH_Viewer'], ['DASH_Analyst'], ['DASH_Viewer', 'DASH_Analyst'], [],
  ]) {
    assert.equal(adminPageAllowed('data-feeds', roles), false, `data-feeds ${roles.join('+')}`);
  }
  for (const roles of [null, undefined, 'DASH_Admin', 'DASH_Technical', {}]) {
    assert.equal(adminPageAllowed('data-feeds', roles), false, `non-array roles ${String(roles)}`);
  }

  for (const id of ['snapshots', 'admin-settings', 'users-access']) {
    for (const roles of [['DASH_Admin'], ['DASH_Viewer', 'DASH_Admin'], ['DASH_Technical', 'DASH_Admin']]) {
      assert.equal(adminPageAllowed(id, roles), true, `${id} ${roles.join('+')}`);
    }
    for (const roles of [['DASH_Technical'], ['DASH_Viewer'], ['DASH_Analyst'], []]) {
      assert.equal(adminPageAllowed(id, roles), false, `${id} ${roles.join('+')}`);
    }
    for (const roles of [null, undefined, 'DASH_Admin']) {
      assert.equal(adminPageAllowed(id, roles), false, `${id} non-array roles`);
    }
  }
});

test('unknown admin ids fail closed to Admin only and never grant Viewer or Technical access', () => {
  for (const id of ['unknown-admin-page', 'not-a-real-admin-id', '']) {
    assert.equal(adminPageAllowed(id, ['DASH_Admin']), true, `${id}: Admin remains required/allowed`);
    for (const roles of [['DASH_Technical'], ['DASH_Viewer'], ['DASH_Analyst'], [], null, undefined]) {
      assert.equal(adminPageAllowed(id, roles), false, `${id}: denied for ${String(roles)}`);
    }
  }
  // Proposed guarded ids must never silently open to Viewer or Technical roles.
  for (const id of ['rule-review', 'rule-history', 'coverage']) {
    for (const roles of [['DASH_Viewer'], ['DASH_Technical'], ['DASH_Analyst'], ['DASH_Viewer', 'DASH_Analyst']]) {
      assert.equal(adminPageAllowed(id, roles), false, `${id}: denied for ${roles.join('+')}`);
    }
  }
});

test('permittedAdminPages filters registry pages by the same role gate', () => {
  const adminIds = (roles) => permittedAdminPages(entries, roles).map((entry) => entry.id);

  const admin = adminIds(['DASH_Admin']);
  for (const id of Object.keys(EXISTING_ADMIN)) assert.ok(admin.includes(id), `Admin sees ${id}`);
  for (const entry of permittedAdminPages(entries, ['DASH_Admin'])) assert.equal(entry.kind, 'admin');

  const technical = adminIds(['DASH_Technical']);
  assert.ok(technical.includes('data-feeds'), 'Technical sees data-feeds');
  for (const id of ['snapshots', 'admin-settings', 'users-access']) {
    assert.ok(!technical.includes(id), `Technical does not see ${id}`);
  }

  const viewer = adminIds(['DASH_Viewer']);
  for (const id of Object.keys(EXISTING_ADMIN)) {
    assert.ok(!viewer.includes(id), `Viewer does not see ${id}`);
  }

  assert.deepEqual(permittedAdminPages([{ id: 'invoiced', kind: 'report' }], ['DASH_Admin']), []);
});
