import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SLICE_KEYS,
  SLICE_LABELS,
  captureDetailReturn,
  carrySlice,
  clearSliceKey,
  describeSlice,
  isValidDetailKey,
  mergeSlice,
  parseSlice,
  planDetailRestore,
  serializeSlice,
  sliceMonthLabel,
  sliceMonthRange,
  sliceSummary,
  sliceValueLabel,
} from '../app/dashboard/report-slice.js';

test('SLICE_KEYS is the fixed allow-list in order', () => {
  assert.deepEqual([...SLICE_KEYS], [
    'month',
    'company',
    'basis',
    'currency',
    'origin',
    'bucket',
    'ageGroup',
  ]);
});

test('round trips a full slice', () => {
  const slice = {
    month: '2025-02',
    company: '1000',
    basis: 'LOCAL',
    currency: 'USD',
    origin: 'NON_PO',
    bucket: 'OPEN_PO_AGE',
  };
  const text = serializeSlice(slice);
  assert.equal(
    text,
    'month=2025-02;company=1000;basis=LOCAL;currency=USD;origin=NON_PO;bucket=OPEN_PO_AGE',
  );
  assert.deepEqual(parseSlice(text), slice);
  assert.deepEqual(parseSlice(serializeSlice(slice)), slice);
});

test('ageGroup is an allow-listed URL-safe key with a strict pattern', () => {
  const key = 'eyJtZWFzdXJlIjoiY29tbWl0bWVudC1hZ2VpbmciLCJ2ZXJzaW9uIjoxMn0';
  const full = {
    month: '2025-02',
    company: '1000',
    basis: 'LOCAL',
    currency: 'USD',
    origin: 'NON_PO',
    bucket: 'OPEN_PO_AGE',
    ageGroup: key,
  };
  const text = serializeSlice(full);
  assert.equal(
    text,
    `month=2025-02;company=1000;basis=LOCAL;currency=USD;origin=NON_PO;bucket=OPEN_PO_AGE;ageGroup=${key}`,
  );
  assert.deepEqual(parseSlice(text), full);
  assert.deepEqual(parseSlice(serializeSlice(full)), full);
  assert.deepEqual(parseSlice(`ageGroup=${key}`), { ageGroup: key });
  assert.equal(serializeSlice({ ageGroup: key }), `ageGroup=${key}`);
  // Only [A-Za-z0-9_-], 1 to 512 characters, is accepted.
  assert.deepEqual(parseSlice('ageGroup='), {});
  assert.deepEqual(parseSlice('ageGroup=abc='), {});
  assert.deepEqual(parseSlice('ageGroup=abc/def'), {});
  assert.deepEqual(parseSlice('ageGroup=abc+def'), {});
  assert.deepEqual(parseSlice('ageGroup=abc;def'), { ageGroup: 'abc' });
  assert.deepEqual(parseSlice('ageGroup=abc def'), {});
  assert.deepEqual(parseSlice('ageGroup=abc.def'), {});
  assert.deepEqual(parseSlice('ageGroup=abc:def'), {});
  assert.deepEqual(parseSlice('ageGroup=abc%3Ddef'), {});
  assert.deepEqual(parseSlice(`ageGroup=${'A'.repeat(512)}`), { ageGroup: 'A'.repeat(512) });
  assert.deepEqual(parseSlice(`ageGroup=${'A'.repeat(513)}`), {});
  assert.deepEqual(serializeSlice({ ageGroup: '4500000001-00010' }), 'ageGroup=4500000001-00010');
  assert.equal(serializeSlice({ ageGroup: 'abc/def' }), '');
  assert.deepEqual(clearSliceKey(full, 'ageGroup'), {
    month: '2025-02',
    company: '1000',
    basis: 'LOCAL',
    currency: 'USD',
    origin: 'NON_PO',
    bucket: 'OPEN_PO_AGE',
  });
  assert.deepEqual(clearSliceKey({ ageGroup: key, company: '1000' }, 'ageGroup'), { company: '1000' });
});

test('invalid values are ignored for each key and never thrown', () => {
  assert.deepEqual(parseSlice('month=2025-13'), {});
  assert.deepEqual(parseSlice('month=2025-1'), {});
  assert.deepEqual(parseSlice('month=2025-00'), {});
  assert.deepEqual(parseSlice('company=abc'), {});
  assert.deepEqual(parseSlice('company=12345'), {});
  assert.deepEqual(parseSlice('company='), {});
  assert.deepEqual(parseSlice('basis=local'), {});
  assert.deepEqual(parseSlice('basis=OTHER'), {});
  assert.deepEqual(parseSlice('currency=usd'), {});
  assert.deepEqual(parseSlice('currency=US'), {});
  assert.deepEqual(parseSlice('currency=USDD'), {});
  assert.deepEqual(parseSlice('origin=po'), {});
  assert.deepEqual(parseSlice('origin=NONE'), {});
  assert.deepEqual(parseSlice('bucket=open-po'), {});
  assert.deepEqual(parseSlice('bucket='), {});
  assert.deepEqual(parseSlice('bucket=A'.repeat(25)), {});
  assert.deepEqual(parseSlice('month=2025-01;company=bad;currency=USD'), {
    month: '2025-01',
    currency: 'USD',
  });
  assert.deepEqual(parseSlice('month;=;nonsense;=x'), {});
});

test('unknown keys are ignored', () => {
  assert.deepEqual(parseSlice('foo=bar;month=2025-03;company=1000;extra=1'), {
    month: '2025-03',
    company: '1000',
  });
  assert.deepEqual(parseSlice('slice=month=2025-03'), {});
});

test('empty and garbage input returns an empty object', () => {
  for (const input of [null, undefined, '', 'garbage', ';;;', '=value', 42, {}]) {
    assert.deepEqual(parseSlice(input), {});
  }
  assert.deepEqual(parseSlice(serializeSlice({})), {});
  assert.equal(serializeSlice({}), '');
  assert.equal(serializeSlice(null), '');
  assert.equal(serializeSlice(undefined), '');
});

test('duplicate keys: last valid value wins', () => {
  assert.deepEqual(parseSlice('month=2025-01;month=2025-05'), { month: '2025-05' });
  assert.deepEqual(parseSlice('month=2025-01;month=2025-13'), { month: '2025-01' });
  assert.deepEqual(parseSlice('month=2025-13;month=2025-05'), { month: '2025-05' });
  assert.deepEqual(parseSlice('company=1000;company=2000;basis=LOCAL;basis=DOCUMENT'), {
    company: '2000',
    basis: 'DOCUMENT',
  });
});

test('output keys always follow SLICE_KEYS order', () => {
  const parsed = parseSlice('bucket=AGED;origin=PO;currency=EUR;basis=DOCUMENT;company=AB1;month=2025-12');
  assert.deepEqual(Object.keys(parsed), [
    'month',
    'company',
    'basis',
    'currency',
    'origin',
    'bucket',
  ]);
  const serialized = serializeSlice({
    bucket: 'AGED',
    origin: 'PO',
    currency: 'EUR',
    basis: 'DOCUMENT',
    company: 'AB1',
    month: '2025-12',
  });
  assert.equal(
    serialized,
    'month=2025-12;company=AB1;basis=DOCUMENT;currency=EUR;origin=PO;bucket=AGED',
  );
});

test('serializeSlice drops invalid values and unknown keys while keeping valid siblings', () => {
  assert.equal(
    serializeSlice({ month: '2025-13', company: 'IE01', currency: 'eur' }),
    'company=IE01',
  );
  assert.equal(
    serializeSlice({
      month: '2025-13',
      company: 'IE01',
      basis: 'LOCAL',
      currency: 'eur',
      origin: 'PO',
      bucket: 'B'.repeat(25),
      unknown: 'value',
    }),
    'company=IE01;basis=LOCAL;origin=PO',
  );
  assert.equal(serializeSlice({ month: '2025-02' }), 'month=2025-02');
  assert.equal(serializeSlice({ unknown: 'value' }), '');
});

test('prototype pollution attempts never become own keys', () => {
  const text = '__proto__=x;constructor=y;prototype=z;month=2025-04';
  const parsed = parseSlice(text);
  assert.deepEqual(parsed, { month: '2025-04' });
  assert.deepEqual(Object.keys(parsed), ['month']);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'prototype'), false);
  assert.equal(parsed.__proto__, Object.prototype);
  assert.equal(Object.getPrototypeOf(parsed), Object.prototype);

  const payload = JSON.parse('{"__proto__":{"polluted":true},"month":"2025-04"}');
  const cleaned = parseSlice(serializeSlice(payload));
  assert.deepEqual(cleaned, { month: '2025-04' });
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal({}.polluted, undefined);
});

test('clearSliceKey returns a copy without one key', () => {
  const original = {
    month: '2025-06',
    company: '1000',
    basis: 'LOCAL',
    currency: 'USD',
    origin: 'PO',
    bucket: 'OPEN',
  };
  const withoutMonth = clearSliceKey(original, 'month');
  assert.deepEqual(withoutMonth, {
    company: '1000',
    basis: 'LOCAL',
    currency: 'USD',
    origin: 'PO',
    bucket: 'OPEN',
  });
  assert.notEqual(withoutMonth, original);
  assert.equal(original.month, '2025-06');

  assert.deepEqual(clearSliceKey(original, 'bucket'), {
    month: '2025-06',
    company: '1000',
    basis: 'LOCAL',
    currency: 'USD',
    origin: 'PO',
  });
  assert.deepEqual(clearSliceKey({ month: '2025-06' }, 'missing'), { month: '2025-06' });
  assert.deepEqual(clearSliceKey({}, 'month'), {});
  assert.deepEqual(clearSliceKey(null, 'month'), {});
  assert.deepEqual(Object.keys(clearSliceKey(original, 'basis')), [
    'month',
    'company',
    'currency',
    'origin',
    'bucket',
  ]);
});

test('clearSliceKey drops prototype payloads and invalid values', () => {
  const payload = JSON.parse(
    '{"__proto__":{"polluted":true},"constructor":"x","prototype":"y",' +
      '"month":"2025-13","company":"IE01","basis":"LOCAL","currency":"eur","unknown":"value"}',
  );
  const cleared = clearSliceKey(payload, 'basis');
  assert.deepEqual(cleared, { company: 'IE01' });
  assert.deepEqual(Object.keys(cleared), ['company']);
  assert.equal(Object.prototype.hasOwnProperty.call(cleared, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleared, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleared, 'prototype'), false);
  assert.equal(Object.getPrototypeOf(cleared), Object.prototype);
  assert.equal({}.polluted, undefined);

  const cleaned = clearSliceKey(
    parseSlice(
      '__proto__=x;constructor=y;prototype=z;month=2025-07;currency=USD;bucket=bad-value',
    ),
    'month',
  );
  assert.deepEqual(cleaned, { currency: 'USD' });
  assert.equal({}.polluted, undefined);
});

test('sliceMonthRange handles January, February leap/non-leap and December', () => {
  assert.deepEqual(sliceMonthRange('2025-01'), { from: '2025-01-01', to: '2025-01-31' });
  assert.deepEqual(sliceMonthRange('2024-02'), { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(sliceMonthRange('2025-02'), { from: '2025-02-01', to: '2025-02-28' });
  assert.deepEqual(sliceMonthRange('2000-02'), { from: '2000-02-01', to: '2000-02-29' });
  assert.deepEqual(sliceMonthRange('1900-02'), { from: '1900-02-01', to: '1900-02-28' });
  assert.deepEqual(sliceMonthRange('2025-12'), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(sliceMonthRange('2025-04'), { from: '2025-04-01', to: '2025-04-30' });
});

test('sliceMonthRange rejects invalid months', () => {
  for (const input of ['2025-13', '2025-00', '2025-1', 'abc', null, undefined, '', '2025-01-01', 202501]) {
    assert.equal(sliceMonthRange(input), null);
  }
});

test('slice chips describe the applied slice in fixed key order', () => {
  assert.equal(sliceMonthLabel('2025-02'), 'February 2025');
  assert.equal(sliceMonthLabel('2025-13'), '');
  assert.equal(sliceValueLabel('basis', 'LOCAL'), 'Local');
  assert.equal(sliceValueLabel('origin', 'NON_PO'), 'No PO');
  assert.equal(sliceValueLabel('company', 'S001'), 'S001');
  assert.equal(SLICE_LABELS.month, 'Month');

  const chips = describeSlice({
    bucket: 'AGED', month: '2025-02', company: '1000', basis: 'LOCAL', currency: 'USD', origin: 'NON_PO',
  });
  assert.deepEqual(chips.map((chip) => chip.key), [
    'month', 'company', 'basis', 'currency', 'origin', 'bucket',
  ]);
  assert.deepEqual(chips.map((chip) => chip.text), [
    'Month: February 2025',
    'Company: 1000',
    'Basis: Local',
    'Currency: USD',
    'Origin: No PO',
    'Category: AGED',
  ]);
  assert.equal(
    sliceSummary({ month: '2025-02', company: '1000', basis: 'LOCAL' }),
    'Month: February 2025 · Company: 1000 · Basis: Local',
  );
  assert.deepEqual(describeSlice({ month: '2025-13', company: 'bad', extra: 'x' }), []);
  assert.deepEqual(describeSlice(null), []);
  assert.equal(sliceSummary(null), '');
});

test('mergeSlice validates values and patch wins in key order', () => {
  assert.deepEqual(
    mergeSlice({ month: '2025-02', company: '1000', currency: 'USD' }, { currency: 'EUR', company: 'bad', origin: 'PO' }),
    { month: '2025-02', company: '1000', currency: 'EUR', origin: 'PO' },
  );
  assert.deepEqual(mergeSlice(null, { month: '2025-02' }), { month: '2025-02' });
  assert.deepEqual(mergeSlice({ month: '2025-02' }, null), { month: '2025-02' });
  assert.deepEqual(mergeSlice({ month: '2025-13' }, { origin: 'bad' }), {});
  assert.deepEqual(Object.keys(mergeSlice({ bucket: 'A', company: '1000' }, {})), ['company', 'bucket']);
});

test('carrySlice discloses which dimensions a related report cannot take', () => {
  const source = { month: '2025-02', company: '1000', basis: 'LOCAL', currency: 'USD', origin: 'PO', bucket: 'AGED' };
  const carried = carrySlice(source, ['company', 'basis', 'currency']);
  assert.deepEqual(carried.slice, { company: '1000', basis: 'LOCAL', currency: 'USD' });
  assert.deepEqual(carried.dropped, ['month', 'origin', 'bucket']);
  assert.deepEqual(carrySlice(source, []).slice, {});
  assert.deepEqual(carrySlice(source, []).dropped, ['month', 'company', 'basis', 'currency', 'origin', 'bucket']);
  assert.deepEqual(carrySlice({ month: 'bad', company: '1000' }, ['month']), { slice: {}, dropped: ['company'] });
  assert.deepEqual(carrySlice(null, ['company']), { slice: {}, dropped: [] });
  assert.deepEqual(carrySlice({ month: '2025-02' }, ['not-a-key']), { slice: {}, dropped: ['month'] });
});

test('isValidDetailKey accepts only an opaque URL-safe identity', () => {
  for (const value of ['abc', 'eyJtZWFzdXJlIjoieCJ9', '4500000001-00010', 'A_b-9', 'A'.repeat(512)]) {
    assert.equal(isValidDetailKey(value), true, value);
  }
  for (const value of ['', 'a b', 'a/b', 'a?b', 'a=b', 'a;b', 'a.b', 'a:b', 'a%3Db', 'A'.repeat(513), null, undefined, 42, {}]) {
    assert.equal(isValidDetailKey(value), false, JSON.stringify(value));
  }
});

test('full-page detail return state remembers the trigger and scroll offset', () => {
  const focused = () => {};
  const rowTrigger = { isConnected: true, focus: focused };
  const other = { isConnected: true, focus: focused };
  const removed = { isConnected: false, focus: focused };

  const snapshot = captureDetailReturn({ trigger: rowTrigger, active: other, scrollY: 640 });
  assert.equal(snapshot.focus, rowTrigger, 'prefers the remembered trigger');
  assert.equal(snapshot.scrollY, 640);

  // A detached trigger falls back to the currently focused control.
  const fallback = captureDetailReturn({ trigger: removed, active: other, scrollY: '120' });
  assert.equal(fallback.focus, other);
  assert.equal(fallback.scrollY, 120);

  // Nothing focusable is stored as null rather than a stale node.
  assert.deepEqual(captureDetailReturn({ trigger: removed, active: null, scrollY: -5 }), { focus: null, scrollY: 0 });
  assert.deepEqual(captureDetailReturn({ trigger: {}, active: null, scrollY: NaN }), { focus: null, scrollY: 0 });
  assert.deepEqual(captureDetailReturn(), { focus: null, scrollY: 0 });
  assert.deepEqual(captureDetailReturn(null), { focus: null, scrollY: 0 });

  // Restore plan returns connected focusable node and safe scroll; removed
  // nodes become null focus so Back never throws after a re-render.
  const restore = planDetailRestore(snapshot);
  assert.equal(restore.focus, rowTrigger);
  assert.equal(restore.scrollY, 640);
  assert.deepEqual(planDetailRestore({ focus: removed, scrollY: '90' }), { focus: null, scrollY: 90 });
  assert.deepEqual(planDetailRestore({ focus: {}, scrollY: -1 }), { focus: null, scrollY: 0 });
  assert.equal(planDetailRestore(null), null);
  assert.equal(planDetailRestore('bad'), null);
});
