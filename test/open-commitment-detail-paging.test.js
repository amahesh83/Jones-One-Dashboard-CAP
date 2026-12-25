// Filters, search, sort and further pages of `explore` (docs/drill-down-pilot-contract.md, sections 4.1, 5.1 and 8):
// every row once at every sort, totals of all matching lines, and a marker that only continues the view it was made for.
// Synthetic data only.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import cds from '@sap/cds';
import { forgetProofs } from '../srv/open-commitment-detail-check.ts';
import { published } from './detail-fixture.js';
import { grant, startServer } from './server.js';

const { SELECT } = cds.ql;
const AMOUNTS = [9, 10, 100, -40, 9, 10.5, 2, 1000, 90];
const AGES = [1, 11, 40, 61, 95, 200];
const BANDS = ['0-30', '0-30', '31-60', '61-90', '91+', '91+'];
// Sixty lines, two to an order, with many equal amounts, dates and ages.
const ORDERS = Array.from({ length: 60 }, (_, i) => {
  const order = Math.floor(i / 2);
  const age = AGES[order % 6];
  return { document_key: String(4_500_000_000 + order), line_key: i % 2 ? '00020' : '00010', company_code: 'S001',
    currency: 'USD', document_date: new Date(Date.UTC(2025, 11, 31 - age)).toISOString().slice(0, 10), age_days: age,
    bucket: BANDS[order % 6], open: AMOUNTS[i % 9] };
});
const SUPPLIERS = ['0000900001', 'ZX77000002', '0000900003'];
const supplierOf = (row) => SUPPLIERS[(Number(row.document_key) - 4_500_000_000) % 3];
const groupOf = (row) => ((Number(row.document_key) - 4_500_000_000) % 2 ? 'P02' : 'P01');

async function server(t) {
  forgetProofs();
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  // One line of another company, so that the clicked company can be changed.
  const loaded = [...ORDERS, { ...ORDERS[0], company_code: 'S002', document_key: '4600000000' }];
  const earlier = await published(loaded, app.db);
  const load = await published(loaded, app.db);
  for (const row of ORDERS) {
    await load.change('jod.raw.EKKO', { LIFNR: supplierOf(row), EKGRP: groupOf(row) }, { EBELN: row.document_key });
  }
  const version = load.clicked.open.version;
  const post = (over = {}) => app.call('viewer', 'open-commitment-detail/explore', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ companies: 'all', company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', category: 'PO',
      expected_version: version, expected_detail_version: version, ...over }) });
  const explore = async (over) => {
    const answer = await post(over);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  // Every page of a view, followed to the last.
  const all = async (over = {}) => {
    const pages = [await explore(over)];
    while (pages.at(-1).next_marker && pages.length < 20) {
      pages.push(await explore({ ...over, marker: pages.at(-1).next_marker }));
    }
    return { pages, rows: pages.flatMap((page) => page.rows) };
  };
  return { app, load, earlier, version, post, explore, all };
}

const id = (row) => `${row.document_key}/${row.line_key}`;
const total = (rows) => rows.reduce((sum, row) => sum + row.open, 0).toFixed(2);
const sorted = (rows, field, direction) => [...rows].sort((a, b) => {
  const [x, y] = [a[field], b[field]];
  const major = x === y ? 0 : (x < y ? -1 : 1) * (direction === 'asc' ? 1 : -1);
  if (major) return major;
  return id(a) < id(b) ? -1 : 1;
});

test('every sort, both ways and at every page size, gives each line once and in order, amounts as numbers', async (t) => {
  const { all } = await server(t);
  for (const field of ['document_key', 'document_date', 'age_days', 'open']) {
    for (const direction of ['asc', 'desc']) {
      const { pages, rows } = await all({ sort: `${field} ${direction}`, top: 25 });
      const expected = sorted(ORDERS, field, direction);
      assert.deepEqual(rows.map(id), expected.map(id), `${field} ${direction}`);
      assert.deepEqual(pages.map((page) => page.rows.length), [25, 25, 10], `${field} ${direction}`);
      assert.deepEqual([pages[2].filtered_total, pages[2].filtered_rows, pages[2].next_marker], [total(ORDERS), 60, null]);
    }
  }
  assert.deepEqual((await all()).pages.map((page) => page.rows.length), [50, 10], 'the default page');
  assert.deepEqual((await all({ top: 100 })).pages.map((page) => page.rows.length), [60]);
});

test('each filter and the search narrow the rows and their totals, and leave the group\'s own', async (t) => {
  const { all } = await server(t);
  for (const [filter, keeps] of [
    [{ bucket: '91+' }, (row) => row.bucket === '91+'],
    [{ date_from: '2025-10-31', date_to: '2025-12-20' }, (row) => row.document_date >= '2025-10-31' && row.document_date <= '2025-12-20'],
    [{ open_min: '10', open_max: '100' }, (row) => row.open >= 10 && row.open <= 100],
    [{ open_max: '-0.000001' }, (row) => row.open < 0],
    [{ purchasing_group: 'P02' }, (row) => groupOf(row) === 'P02'],
    [{ supplier_code: 'ZX77000002' }, (row) => supplierOf(row) === 'ZX77000002'],
    [{ search: 'ZX77' }, (row) => supplierOf(row) === 'ZX77000002'],
    [{ search: '450000001' }, (row) => row.document_key.startsWith('450000001')],
    [{ search: '000090' }, (row) => supplierOf(row).startsWith('000090')],
    [{ bucket: '0-30', purchasing_group: 'P01', open_min: '9', search: '45' },
      (row) => row.bucket === '0-30' && groupOf(row) === 'P01' && row.open >= 9],
  ]) {
    const name = JSON.stringify(filter);
    const expected = ORDERS.filter(keeps);
    assert.ok(expected.length > 0 && expected.length < ORDERS.length, name);
    const { pages, rows } = await all({ ...filter, sort: 'open desc', top: 25 });
    assert.deepEqual(rows.map(id), sorted(expected, 'open', 'desc').map(id), name);
    for (const page of pages) {
      assert.deepEqual([page.filtered_total, page.filtered_rows, page.population_total, page.population_rows, page.state],
        [total(expected), expected.length, total(ORDERS), 60, 'READY'], name);
    }
  }
  const { pages } = await all({ search: 'NOTHING1' });
  assert.deepEqual([pages[0].state, pages[0].filtered_rows, pages[0].filtered_total, pages[0].rows, pages[0].next_marker,
    pages[0].population_rows], ['READY', 0, '0.00', [], null, 60]);
  assert.equal((await all({ search: 'Synthetic' })).rows.length, 0, 'a name is never searched');
});

test('input that is not accepted is refused without repeating it', async (t) => {
  const { post } = await server(t);
  for (const over of [{ bucket: '1-30' }, { date_from: '2025-12-01' }, { date_to: '2025-12-01' },
    { date_from: '2025-02-29', date_to: '2025-12-01' }, { open_min: '1e3' }, { open_max: '1.0000001' },
    { search: 'MARKED%VALUE' }, { search: 'M'.repeat(41) }, { supplier_code: 'MARKEDVALUE' }, { purchasing_group: 'P001' },
    { sort: 'open sideways' }, { top: 10 }, { top: 25.5 }, { marker: 'not a marker' }]) {
    const answer = await post(over);
    assert.equal(answer.status, 400, JSON.stringify(over));
    assert.doesNotMatch(JSON.stringify(answer.body), /MARKED|MMMM/, JSON.stringify(over));
  }
});

test('a marker continues only the view it was made for, and only with the versions it was made with', async (t) => {
  const { post, explore, app, earlier, version } = await server(t);
  const view = { sort: 'open asc', top: 25, search: '45' };
  const first = await explore(view);
  const marker = first.next_marker;
  assert.equal((await explore({ ...view, marker })).rows.length, 25);
  const status = async (over) => (await post({ ...view, marker, ...over })).status;
  for (const over of [{ sort: 'open desc' }, { sort: 'age_days asc' }, { top: 50 }, { search: '450' }, { search: undefined },
    { bucket: '91+' }, { basis: 'LOCAL', currency: 'GBP' }, { companies: 'S001' }, { company_code: 'S002' },
    { expected_detail_version: undefined }]) {
    assert.equal(await status(over), 400, JSON.stringify(over));
  }
  const read = JSON.parse(Buffer.from(marker, 'base64url').toString('utf8'));
  const written = (changed) => Buffer.from(JSON.stringify({ ...read, ...changed })).toString('base64url');
  for (const changed of [{ k: 'history' }, { at: read.at.slice(1) }, { at: [1, read.at[1], read.at[2]] },
    { at: ['1); DROP', read.at[1], read.at[2]] }, { at: [read.at[0], 7, read.at[2]] }, { f: 'x' }, { v: ['1', '1'] }]) {
    assert.equal((await post({ ...view, marker: written(changed) })).status, 400, JSON.stringify(changed));
  }
  // A changed position grants nothing: it only says where to go on within the lines of this view.
  const moved = await explore({ ...view, marker: written({ at: ['-1000000', '0', '0'] }) });
  assert.deepEqual(moved.rows.map(id), first.rows.map(id));
  const beyond = await explore({ ...view, marker: written({ at: ['99999999', '9', '9'] }) });
  assert.deepEqual([beyond.rows, beyond.filtered_rows, beyond.next_marker], [[], 60, null]);

  // Only the versions differ: the marker of the view before a new publication.
  assert.equal((await post({ ...view, marker: written({ v: [version, earlier.clicked.ageing.version] }) })).status, 409);
  const rows = await app.db.run(SELECT.from('jod.audit.Events').where({ subject: 'OpenCommitmentDetailService.explore' }));
  assert.deepEqual(JSON.parse(rows.at(-1).filter).filters, ['search']);
  assert.doesNotMatch(rows.map((row) => row.filter).join(), /"45|4500000|open asc|base64/);
});
