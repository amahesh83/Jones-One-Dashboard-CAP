// Session-scoped dashboard scope persistence: only harmless company codes,
// dates and currency view are stored under jod-scope-v1; restore validates
// against freshly loaded authorised companies and access, never falling back
// to All companies.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SCOPE_STORAGE_KEY,
  clearStoredScope,
  inspectStoredScope,
  normalizeScopeView,
  readStoredScope,
  validateStoredScope,
  writeStoredScope,
} from '../app/dashboard/scope-storage.js';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
    value: (key) => values.get(key),
    keys: () => [...values.keys()],
  };
}

test('only the four harmless scope fields are written under jod-scope-v1', () => {
  assert.equal(SCOPE_STORAGE_KEY, 'jod-scope-v1');
  const storage = memoryStorage();
  const written = writeStoredScope(storage, {
    companies: 's002, S001, s001',
    from: '2025-01-01',
    to: '2025-12-31',
    currency: 'document',
    companyNames: 'Synthetic Company Secret',
    token: 'secret-token',
    rows: [{ amount: '100.125' }],
  });
  assert.equal(written, true);
  assert.deepEqual(storage.keys(), ['jod-scope-v1']);
  assert.deepEqual(JSON.parse(storage.value('jod-scope-v1')), {
    companies: 'S001,S002',
    from: '2025-01-01',
    to: '2025-12-31',
    currency: 'document',
  });
  const raw = storage.value('jod-scope-v1');
  assert.doesNotMatch(raw, /Synthetic|secret|100\.125|token/i);
  assert.doesNotMatch(raw, /name/i);
});

test('invalid views are rejected and never written', () => {
  for (const view of [
    null,
    {},
    { companies: '' },
    { companies: 'all, S001' },
    { companies: 'S001;drop' },
    { companies: 'S001', from: '2025-01-01', to: '' },
    { companies: 'S001', from: '', to: '2025-12-31' },
    { companies: 'S001', from: '2025-02-30', to: '2025-12-31' },
    { companies: 'S001', from: '2025-12-31', to: '2025-01-01' },
  ]) {
    assert.equal(normalizeScopeView(view), null, JSON.stringify(view));
    const storage = memoryStorage();
    assert.equal(writeStoredScope(storage, view), false, JSON.stringify(view));
    assert.equal(storage.value('jod-scope-v1'), undefined);
  }
  // A valid view normalizes dates and currency safely.
  assert.deepEqual(normalizeScopeView({ companies: 'all', from: '', to: '', currency: 'group-eur' }), {
    companies: 'all', from: '', to: '', currency: 'company',
  });
});

test('reads approve only valid stored JSON and ignore extra fields', () => {
  const storage = memoryStorage({
    'jod-scope-v1': JSON.stringify({
      companies: 'S001', from: '2025-01-01', to: '2025-12-31', currency: 'company',
      names: ['Synthetic'], token: 'abc',
    }),
  });
  assert.deepEqual(readStoredScope(storage), {
    companies: 'S001', from: '2025-01-01', to: '2025-12-31', currency: 'company',
  });
  for (const raw of [
    '{broken',
    'null',
    '[]',
    JSON.stringify({ companies: 'ALL,S001' }),
    JSON.stringify({ companies: 'S001', from: '2025-01-01', to: '', currency: 'company' }),
  ]) {
    assert.equal(readStoredScope(memoryStorage({ 'jod-scope-v1': raw })), null, raw);
  }
  assert.equal(readStoredScope(null), null);
  assert.equal(readStoredScope({ getItem() { throw new Error('blocked'); } }), null);
});

test('inspection distinguishes no saved scope from a corrupt saved value', () => {
  assert.deepEqual(inspectStoredScope(memoryStorage()), { present: false, view: null });
  assert.deepEqual(inspectStoredScope(null), { present: false, view: null });
  for (const raw of [
    '',
    '{broken',
    'null',
    '[]',
    JSON.stringify({ companies: 'S001', from: '2025-01-01', to: '' }),
  ]) {
    assert.deepEqual(inspectStoredScope(memoryStorage({ 'jod-scope-v1': raw })), {
      present: true, view: null,
    }, raw);
  }
  assert.deepEqual(inspectStoredScope({
    getItem() { throw new Error('blocked'); },
  }), { present: false, view: null });
  assert.deepEqual(inspectStoredScope(memoryStorage({
    'jod-scope-v1': JSON.stringify({ companies: 'S001', from: '', to: '', currency: 'company' }),
  })), {
    present: true, view: { companies: 'S001', from: '', to: '', currency: 'company' },
  });
});

test('clearing removes the stored scope and tolerates blocked storage', () => {
  const storage = memoryStorage({ 'jod-scope-v1': '{}', other: 'keep' });
  assert.equal(clearStoredScope(storage), true);
  assert.equal(storage.value('jod-scope-v1'), undefined);
  assert.equal(storage.value('other'), 'keep');
  assert.equal(clearStoredScope({ removeItem() { throw new Error('blocked'); } }), false);
  assert.equal(clearStoredScope(null), false);
});

test('restore validates authorised companies and access; explicit selections never become All', () => {
  const roles = ['DASH_Viewer'];
  const saved = { companies: 'S001,S002', from: '2025-01-01', to: '2025-12-31', currency: 'company' };

  assert.deepEqual(validateStoredScope(saved, {
    authorizedCodes: ['S002', 'S001'], roles,
  }), { ok: true, view: saved });

  const revoked = validateStoredScope(saved, {
    authorizedCodes: ['S001'], roles,
  });
  assert.equal(revoked.ok, false);
  assert.equal(revoked.reason, 'revoked');
  assert.equal(revoked.view, null);

  const revokedByCase = validateStoredScope(saved, {
    authorizedCodes: ['s001'], roles,
  });
  assert.equal(revokedByCase.ok, false);
  assert.equal(revokedByCase.view, null);

  const noRoles = validateStoredScope(saved, {
    authorizedCodes: ['S001', 'S002'], roles: [],
  });
  assert.equal(noRoles.ok, false);
  assert.equal(noRoles.reason, 'access');

  const noCompanies = validateStoredScope(saved, {
    authorizedCodes: [], roles,
  });
  assert.equal(noCompanies.ok, false);
  assert.equal(noCompanies.view, null);

  for (const invalid of [null, { companies: '' }, { companies: 'S001', from: '2025-01-01', to: '' }]) {
    const result = validateStoredScope(invalid, { authorizedCodes: ['S001'], roles });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid');
    assert.equal(result.view, null);
  }
});

test('an explicitly saved All choice restores only when access and companies are confirmed', () => {
  const savedAll = { companies: 'all', from: '', to: '', currency: 'company' };
  assert.deepEqual(validateStoredScope(savedAll, {
    authorizedCodes: ['S001'], roles: ['DASH_Viewer'],
  }), { ok: true, view: savedAll });
  assert.equal(validateStoredScope(savedAll, { authorizedCodes: ['S001'], roles: [] }).ok, false);
  assert.equal(validateStoredScope(savedAll, { authorizedCodes: [], roles: ['DASH_Viewer'] }).ok, false);
});
