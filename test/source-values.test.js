// Shared SAP source-value helpers (srv/source-values.ts; docs/blank-source-values.md §11.1 #3, DQ-4/DQ-7/DQ-10).
// Synthetic values only. These helpers did not exist before F1, so every case here fails without the module.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import {
  ALL_ZERO_BLANK_TEXT_FIELDS, ReferenceTableIncompleteError, blankAccountKey, currencyCode,
  currencyPlaces, isBlankWbsKey, sapBlank, sapDate, tcurxCompleteForLoad,
} from '../srv/source-values.ts';
import { parseDecimal } from '../srv/measures/decimal.ts';

test('sapBlank: null, empty and all-spaces are blank; a plain all-zero value is not', () => {
  for (const value of [null, undefined, '', '   ', ' \t ']) assert.equal(sapBlank(value), true, JSON.stringify(value));
  // §11.1 #3 field by field: '00000000' is blank only for named fields, never by default.
  for (const value of ['0', '00000000', 'EUR', ' 2026 ', 0]) assert.equal(sapBlank(value), false, JSON.stringify(value));
});

test('sapBlank with allZeroIsBlank, and the named WBS key, treat all zeros as blank', () => {
  assert.deepEqual(ALL_ZERO_BLANK_TEXT_FIELDS, ['PS_PSP_PNR']);
  assert.equal(sapBlank('00000000', { allZeroIsBlank: true }), true);
  assert.equal(sapBlank('0', { allZeroIsBlank: true }), true);
  assert.equal(sapBlank('0001', { allZeroIsBlank: true }), false);
  assert.equal(isBlankWbsKey('00000000'), true, 'PS_PSP_PNR all-zero means no WBS');
  assert.equal(isBlankWbsKey(''), true);
  assert.equal(isBlankWbsKey('00012345'), false);
});

test('amounts are never blank-normalised: blank detection converts nothing to zero', () => {
  assert.equal(sapBlank(''), true, 'blank detection only');
  assert.equal(sapBlank('0'), false, 'a real zero amount stays a value');
  assert.equal(sapBlank('0.00'), false);
  // The amount parser is untouched by the shared helpers: '' is refused, never read as 0 (DQ-9 today).
  assert.throws(() => parseDecimal(''), /finite plain decimal/);
  assert.deepEqual(parseDecimal('0'), { coefficient: 0n, scale: 0 });
});

test('sapDate: blank and 00000000 are null, a valid DATS converts, a non-blank invalid date throws', () => {
  assert.equal(sapDate('20260110'), '2026-01-10');
  for (const value of [null, undefined, '', '   ', '00000000']) assert.equal(sapDate(value), null, JSON.stringify(value));
  assert.equal(sapBlank('00000000'), false, 'the same text is not blank for a plain field');
  for (const value of ['20260230', '20261301', '2026-01-10', 'abc', '2026011']) {
    assert.throws(() => sapDate(value), /Invalid SAP date/, JSON.stringify(value));
  }
});

test('currencyCode: blank is null, three capitals pass, anything else present throws', () => {
  assert.equal(currencyCode('EUR'), 'EUR');
  assert.equal(currencyCode('JPY'), 'JPY');
  for (const value of [null, undefined, '', '   ']) assert.equal(currencyCode(value), null, JSON.stringify(value));
  for (const value of ['eur', 'EURO', 'EU', 'E1R', ' EUR']) {
    assert.throws(() => currencyCode(value), /Invalid currency code/, JSON.stringify(value));
  }
});

test('currencyPlaces: a TCURX hit wins, junk rows for unused keys are never looked at', () => {
  assert.equal(currencyPlaces('BHD', { BHD: 3, JPY: 0 }, true), 3);
  assert.equal(currencyPlaces('JPY', new Map([['JPY', '0']]), true), 0, 'string CURRDEC from RAW works');
  assert.equal(currencyPlaces('BHD', { '11': 11, '14': 14, BHD: 3 }, false), 3, 'QAS junk keys (11 to 14 places) ignored');
  for (const bad of [7, -1, 2.5, null, 'x', '']) {
    assert.throws(() => currencyPlaces('EUR', { EUR: bad }, true), /Unsupported TCURX decimals for EUR: currency precision is unsupported/, JSON.stringify(bad));
  }
});

test('currencyPlaces: missing defaults to 2 only for a valid code from a known-complete extract', () => {
  assert.equal(currencyPlaces('EUR', { JPY: 0 }, true), 2, 'EUR has no TCURX row on QAS (PR 209)');
  assert.throws(
    () => currencyPlaces('EUR', { JPY: 0 }, false),
    (error) => error instanceof ReferenceTableIncompleteError
      && error.name === 'ReferenceTableIncompleteError'
      && error.message.startsWith('reference table incomplete'),
    'missing row + incomplete TCURX stops with the named error',
  );
  assert.throws(() => currencyPlaces('eur', {}, true), /Invalid currency code/, 'invalid code never defaults');
  assert.throws(() => currencyPlaces('', {}, true), /Invalid currency code/, 'blank code never defaults');
  assert.throws(() => currencyPlaces(null, {}, false), /reference table incomplete/);
});

test('blankAccountKey keeps the allocation rule (DQ-10): blank or all-zero keys are not set', () => {
  assert.equal(blankAccountKey('00000000'), '');
  assert.equal(blankAccountKey('0'), '');
  assert.equal(blankAccountKey(null), '');
  assert.equal(blankAccountKey('   '), '');
  assert.equal(blankAccountKey(' 000123 '), '000123');
  assert.equal(blankAccountKey('ABC'), 'ABC');
});

test('tcurxCompleteForLoad reads completeness from the load TCURX LoadLog row', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const { INSERT } = cds.ql;
  const put = (load_id, row) => db.run(INSERT.into('jod.load.LoadLog').entries({
    load_id, table_name: 'TCURX', started_at: '2026-01-01T00:00:00.000Z', finished_at: '2026-01-01T00:00:00.000Z',
    seconds: 1, slices: 1, retries: 0, trimmed_rows: 0, note: '', complete: true, ...row,
  }));
  assert.equal(await tcurxCompleteForLoad(db, 'no-such-load'), false, 'no LoadLog row is not known complete');
  await put('complete-load', { status: 'ok', source_rows: 2, loaded_rows: 2 });
  assert.equal(await tcurxCompleteForLoad(db, 'complete-load'), true);
  await put('short-load', { status: 'ok', source_rows: 3, loaded_rows: 2 });
  assert.equal(await tcurxCompleteForLoad(db, 'short-load'), false, 'source and loaded rows must match');
  await put('failed-load', { status: 'failed', source_rows: 2, loaded_rows: 2 });
  assert.equal(await tcurxCompleteForLoad(db, 'failed-load'), false);
  await put('empty-load', { status: 'ok', source_rows: 0, loaded_rows: 0 });
  assert.equal(await tcurxCompleteForLoad(db, 'empty-load'), false, 'zero loaded rows is not known complete');
});
