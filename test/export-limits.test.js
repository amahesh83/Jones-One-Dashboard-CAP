import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXPORT_LIMIT_TEXT, EXPORT_ROW_LIMITS, isExportBusy, rowLimitText } from '../app/dashboard/export-limits.js';

test('AUD-06: the screens state the same export limits as the server', () => {
  const server = readFileSync(new URL('../srv/export.ts', import.meta.url), 'utf8');
  const [, csv, xlsx] = server.match(/exportLimits = \{ csv: ([\d_]+), xlsx: ([\d_]+) \}/);
  assert.deepEqual({ ...EXPORT_ROW_LIMITS }, { csv: Number(csv.replaceAll('_', '')), xlsx: Number(xlsx.replaceAll('_', '')) });
  assert.equal(EXPORT_LIMIT_TEXT, 'CSV takes up to 500,000 rows and Excel up to 5,000; a larger result is refused.');
  assert.equal(rowLimitText('xlsx'), '5,000');
  assert.equal(isExportBusy({ code: 'ExportBusy' }), true);
  assert.equal(isExportBusy({ code: 'TooManyRows' }), false);
});
