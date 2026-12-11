import assert from 'node:assert/strict';
import test from 'node:test';
import { DESCRIPTION_KINDS, resolveDescription } from '../srv/measures/descriptions.ts';

const row = (kind, code, language, text) => ({ kind, code, language, text });

test('workspace-language text wins over English and preserves the stable code', () => {
  const result = resolveDescription('company', 'C001', [
    row('company', 'C001', 'EN', 'Synthetic Company English'),
    row('company', 'C001', 'FR', 'Société synthétique'),
  ], 'FR', 'EN');

  assert.deepEqual(result, {
    kind: 'company', code: 'C001', description: 'Société synthétique', language: 'FR',
    status: 'available', label: 'C001 — Société synthétique',
  });
});

test('English text is the fallback when workspace-language text is absent', () => {
  const result = resolveDescription('plant', 'P001', [row('plant', 'P001', 'EN', 'Synthetic Plant')], 'DE', 'EN');

  assert.equal(result.description, 'Synthetic Plant');
  assert.equal(result.language, 'EN');
  assert.equal(result.label, 'P001 — Synthetic Plant');
});

test('missing, blank, or ambiguous text retains the code and says unavailable', () => {
  for (const rows of [
    [],
    [row('material', 'M001', 'DE', '   ')],
    [row('material', 'M001', 'DE', 'Erste'), row('material', 'M001', 'DE', 'Zweite')],
  ]) {
    const result = resolveDescription('material', 'M001', rows, 'DE', 'EN');
    assert.equal(result.code, 'M001');
    assert.equal(result.description, null);
    assert.equal(result.language, null);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.label, 'M001 (Description unavailable)');
  }
});

test('ambiguous workspace-language text cannot be masked by a unique English fallback', () => {
  const result = resolveDescription('company', 'C001', [
    row('company', 'C001', 'DE', 'Synthetische Firma Eins'),
    row('company', 'C001', 'DE', 'Synthetische Firma Zwei'),
    row('company', 'C001', 'EN', 'Synthetic Company'),
  ], 'DE', 'EN');

  assert.equal(result.code, 'C001');
  assert.equal(result.description, null);
  assert.equal(result.language, null);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.label, 'C001 (Description unavailable)');
});

test('text for another kind or code cannot become a guessed description', () => {
  const rows = [row('material', 'M001', 'EN', 'Synthetic Material')];
  assert.equal(resolveDescription('material-group', 'M001', rows, 'EN', 'EN').status, 'unavailable');
  assert.equal(resolveDescription('material', 'M002', rows, 'EN', 'EN').status, 'unavailable');
});

test('the resolver covers the requested description domains', () => {
  assert.deepEqual(DESCRIPTION_KINDS, [
    'company', 'plant', 'purchasing-organization', 'purchasing-group', 'document-type',
    'item-category', 'material', 'material-group',
  ]);
});

test('empty stable codes and missing language keys are refused', () => {
  assert.throws(() => resolveDescription('company', '', [], 'EN', 'EN'), /stable code/);
  assert.throws(() => resolveDescription('company', 'C001', [], '', 'EN'), /language keys/);
});
