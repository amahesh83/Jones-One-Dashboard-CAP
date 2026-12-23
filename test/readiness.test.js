// One test per readiness state of the Invoiced service.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { controlTotals } from '../srv/invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { SUPPLIER_CLASSES } from '../srv/measures/supplier-classes.ts';
import { startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, carol: viewer, dave: viewer, erin: viewer });
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
const grant = (user_id, ...codes) => db.run(INSERT.into('jod.access.UserCompanies')
  .entries(codes.map((company_code) => ({ user_id, company_code }))));
await grant('alice', 'S001');
await grant('bob', 'S001', 'S002', 'S003');
// Z999 is in no load.
await grant('dave', 'S003', 'Z999');
await grant('erin', 'Z999');

const get = (user, path) => call(user, `invoiced/${path}`);
const summary = (user, args) => get(user, `summary(${args})`);

// Publishes the synthetic load, plus one zero line on 1 March so there is an empty month between.
async function publish() {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  await db.run(INSERT.into('jod.core.InvoiceLines').entries({
    load_id, company_code: 'S001', document_key: 'ZERO', line_key: '001', posting_date: '2026-03-01',
    origin: 'PO', event_kind: 'INVOICE', net_document: '0', currency_document: 'BHD',
    net_local: '0', currency_local: 'JPY', reversal_document: '', reversal_line: '',
  }));
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  for (const row of rows) delete row.load_id;
  const expected = controlTotals(rows, {
    company_currencies: { S001: 'JPY', S002: 'BHD' }, currency_decimals: { BHD: 3, JPY: 0 },
  });
  const { version, problem } = await stageInvoiced(db, load_id, expected);
  assert.equal(problem, '');
  await publishInvoiced(db, version);
}

const shown = (totals) => totals.map((t) => `${t.basis} ${t.company_code} ${t.currency} ${t.origin} ${t.total}`).sort();

test('not published: 424 SourceNotPublished on the card and the rows, never zero', async () => {
  for (const path of ["summary(companies='all')", 'Lines?companies=all', 'Lines/$count?companies=all']) {
    const { status, body } = await get('bob', path);
    assert.equal(status, 424, path);
    assert.equal(body.error.code, 'SourceNotPublished', path);
  }
});

test('not permitted comes first, so it reveals nothing about what is published', async () => {
  assert.equal((await summary('alice', "companies='S002'")).status, 403);
  assert.equal((await summary('carol', "companies='all'")).status, 403);
  assert.equal((await summary('alice', '')).status, 400);
});

test('ready: the card shows the parity totals of the live version', async () => {
  await publish();
  const { status, body } = await summary('bob', "companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.readiness, 'ready');
  assert.equal(body.version, 1);
  assert.deepEqual([body.covered_from, body.covered_to, body.not_published], ['2026-01-01', '2026-03-01', []]);
  const parity = JSON.parse(readFileSync(new URL('../parity/invoiced/expected.json', import.meta.url), 'utf8'));
  assert.deepEqual(shown(body.totals), shown(parity.groups));
});

test('supplier spend returns six exact buckets for the same Invoiced version and selection', async () => {
  const args = "companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31";
  const invoice = (await summary('bob', args)).body;
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: invoice.version }));
  const supplierByDocument = new Map([
    ['FI-2026-1700000001', '0000100001'],
    ['FI-2026-1900000001', '0000800001'],
    ['MM-2026-5100000001', '0000001234'],
    ['MM-2026-5100000002', 'IC000001'],
    ['FI-2026-1900000002', '0000500001'],
  ]);
  for (const [document_key, supplier_key] of supplierByDocument) {
    await db.run(UPDATE('jod.core.InvoiceLines').set({ supplier_key }).where({ load_id, document_key }));
  }
  // This nonzero March posting is outside January. Ignoring the date filter adds it to Unclassified.
  await db.run(UPDATE('jod.core.InvoiceLines').set({ net_document: '1.000000', net_local: '1.000000' })
    .where({ load_id, document_key: 'ZERO' }));
  try {
    const { status, body } = await get('bob', `supplierSpend(${args},expected_version=${invoice.version})`);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.version, invoice.version);
    assert.deepEqual(body.not_published, invoice.not_published);
    const key = (group) => `${group.basis}/${group.company_code}/${group.currency}`;
    const expected = new Map([
      ['DOCUMENT/S001/BHD', ['-50.000000', '50.000000', '100.125000', '-20.125000', '0.000000', '0.000000', '80.000000']],
      ['LOCAL/S001/JPY', ['-500.000000', '500.000000', '1000.000000', '-200.000000', '0.000000', '0.000000', '800.000000']],
      ['DOCUMENT/S002/JPY', ['0.000000', '0.000000', '0.000000', '0.000000', '100.000000', '0.000000', '100.000000']],
      ['LOCAL/S002/BHD', ['0.000000', '0.000000', '0.000000', '0.000000', '0.250000', '0.000000', '0.250000']],
    ]);
    assert.deepEqual(body.groups.map((group) => key(group)).sort(), [...expected.keys()].sort());
    for (const group of body.groups) {
      const totals = [...group.buckets.map((bucket) => bucket.amount), group.invoiced];
      assert.deepEqual(totals, expected.get(key(group)), key(group));
      assert.deepEqual(group.buckets.map((bucket) => bucket.bucket), [...SUPPLIER_CLASSES]);
      const parent = invoice.totals.filter((total) => total.basis === group.basis &&
        total.company_code === group.company_code && total.currency === group.currency);
      const millionths = (text) => {
        const negative = text.startsWith('-');
        const [whole, places = ''] = text.replace(/^-/, '').split('.');
        const value = BigInt(`${whole}${places.padEnd(6, '0')}`);
        return negative ? -value : value;
      };
      assert.equal(parent.reduce((sum, total) => sum + millionths(total.total), 0n), millionths(group.invoiced));
    }
    assert.equal(JSON.stringify(body).includes('0000100001'), false); // supplier keys stay private.
  } finally {
    await db.run(UPDATE('jod.core.InvoiceLines').set({ net_document: '0', net_local: '0' })
      .where({ load_id, document_key: 'ZERO' }));
  }
  assert.equal((await get('bob', `supplierSpend(${args},expected_version=${invoice.version + 1})`)).status, 409);
});

// AUD-05: the breakdown used to read every invoice line and refuse above 100,000. It is now added up in the database.
test('supplier spend answers for more than 100,000 invoice lines and still ties to Invoiced', async () => {
  const args = "companies='S001'";
  const before = (await summary('bob', args)).body;
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: before.version }));
  // 100,001 lines of 1.25 BHD (250 JPY), spread over a subcontractor, a creditor and no supplier.
  await db.run(`INSERT INTO jod_core_InvoiceLines (load_id, company_code, document_key, line_key, posting_date, origin,
      event_kind, net_document, currency_document, net_local, currency_local, reversal_document, reversal_line, supplier_key)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100001)
    SELECT '${load_id}', 'S001', 'BULK-' || i, '001', '2026-02-10', 'PO', 'INVOICE', 1.25, 'BHD', 250, 'JPY', '', '',
      CASE i % 3 WHEN 0 THEN '0000800001' WHEN 1 THEN '0000100001' ELSE NULL END FROM n`);
  try {
    const { status, body } = await get('bob', `supplierSpend(${args},expected_version=${before.version})`);
    assert.equal(status, 200, JSON.stringify(body));
    const after = (await summary('bob', args)).body;
    for (const group of body.groups) {
      const parents = after.totals.filter((t) => t.basis === group.basis && t.currency === group.currency);
      assert.equal(parents.reduce((sum, t) => sum + Number(t.total), 0), Number(group.invoiced), group.basis);
    }
    const bulk = (bucket) => body.groups.find((g) => g.basis === 'LOCAL').buckets.find((b) => b.bucket === bucket).amount;
    assert.equal(Number(bulk('UNCLASSIFIED')) >= 33333 * 250, true);
    assert.equal(Number(bulk('SUBCONTRACTOR')) >= 33333 * 250, true);
  } finally {
    await db.run(`DELETE FROM jod_core_InvoiceLines WHERE load_id = '${load_id}' AND document_key LIKE 'BULK-%'`);
  }
});

test('the card is the sum of its rows, for the caller\'s companies only', async () => {
  const { body } = await summary('alice', "companies='all'");
  assert.deepEqual([...new Set(body.totals.map((t) => t.company_code))], ['S001']);
  const rows = (await get('alice', "Lines?companies=all&$filter=origin eq 'PO'")).body.value;
  const card = body.totals.find((t) => t.basis === 'DOCUMENT' && t.origin === 'PO');
  assert.equal(rows.length, card.lines);
  // Added as whole numbers of a millionth, so no float can hide a lost digit.
  const millionths = (text) => {
    const [whole, places = ''] = text.split('.');
    return BigInt(whole + places.padEnd(6, '0'));
  };
  assert.equal(rows.reduce((sum, row) => sum + millionths(row.net_document), 0n), millionths(card.total));
});

test('no data: the period is covered but holds nothing', async () => {
  const { body } = await summary('bob', "companies='S001',date_from=2026-02-01,date_to=2026-02-28");
  assert.deepEqual([body.readiness, body.totals], ['no-data', []]);
});

test('a real zero is ready, not no data', async () => {
  const { body } = await summary('bob', "companies='S001',date_from=2026-03-01,date_to=2026-03-01");
  assert.equal(body.readiness, 'ready');
  assert.deepEqual(body.totals.map((t) => t.total), ['0.000', '0']);
});

test('partial: a range that reaches past the published dates, with the covered dates and what is there', async () => {
  for (const range of ['date_from=2025-12-01,date_to=2026-01-31', 'date_from=2026-02-01,date_to=2026-12-31']) {
    const { body } = await summary('bob', `companies='S001',${range}`);
    assert.equal(body.readiness, 'partial', range);
    assert.deepEqual([body.covered_from, body.covered_to], ['2026-01-01', '2026-03-01']);
  }
  const { body } = await summary('bob', "companies='S001',date_from=2025-12-01,date_to=2026-01-31");
  assert.ok(body.totals.length > 0);
});

test('wrong period: outside what is published, and the answer says what is covered', async () => {
  const { body } = await summary('bob', "companies='all',date_from=2025-01-01,date_to=2025-12-31");
  assert.deepEqual([body.readiness, body.totals], ['wrong-period', []]);
  assert.deepEqual([body.covered_from, body.covered_to], ['2026-01-01', '2026-03-01']);
});

test('a chosen company the version does not hold is named, and alone it is 424', async () => {
  assert.deepEqual((await summary('bob', "companies='all'")).body.not_published, ['S003']);
  assert.equal((await summary('bob', "companies='S003'")).status, 424);
  assert.equal((await get('bob', 'Lines?companies=S003')).status, 424);
});

// AUD-18: a company the load read with nothing in it looked the same as one that was never published. It is now also
// named in `no_activity`; it stays in `not_published`, and alone it is still 424, until the zero is checked in SAP.
test('a company a completed load read with no rows is named as no activity, and stays not published', async () => {
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: 1 }));
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id }));
  const record = (change) => db.run(cds.ql.UPDATE('jod.load.LoadHeader').set(change).where({ load_id }));
  const named = ({ not_published, no_activity }) => [not_published, no_activity];
  try {
    // The masters list S003 in every load, loaded or not: without the loader's completion record nothing is claimed.
    await record({ plan: 'loader', state: 'loading' });
    const before = (await summary('bob', "companies='all'")).body;
    assert.deepEqual(named(before), [['S003'], []]);
    await record({ state: 'complete' });
    const all = (await summary('bob', "companies='all'")).body;
    assert.deepEqual(all, { ...before, no_activity: ['S003'] }, 'nothing else changes');
    assert.equal((await summary('bob', "companies='S003'")).status, 424);
    assert.deepEqual(named((await get('bob', "headline(companies='all')")).body), [['S003'], ['S003']]);
    assert.deepEqual(named((await get('bob', "supplierSpend(companies='all',expected_version=1)")).body), [['S003'], ['S003']]);
  } finally {
    await record({ plan: header.plan, state: header.state });
  }
});

// The build leaves some invoices out and only notes them: such a company has activity that is not shown, not none.
test('a company with invoices left out of the build is not reported as no activity', async () => {
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: 1 }));
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id }));
  const record = (change) => db.run(cds.ql.UPDATE('jod.load.LoadHeader').set(change).where({ load_id }));
  const left = {
    'jod.core.InvoiceNotes': { load_id, company_code: 'S003', kind: 'excluded', reason: 'G/L lines: foreign currency, no local amount available', items: 7 },
    'jod.core.DataNotes': { load_id, measure: 'invoiced', company_code: 'S003', table_name: 'BSIK/BSAK', field_name: 'BELNR', reason: 'orphan_item', outcome: 'LIST', currency_document: '', items: 1 },
  };
  try {
    await record({ plan: 'loader', state: 'complete' });
    for (const [table, row] of Object.entries(left)) {
      await db.run(INSERT.into(table).entries(row));
      try {
        const all = (await summary('bob', "companies='all'")).body;
        assert.deepEqual([all.not_published, all.no_activity], [['S003'], []], table);
      } finally {
        await db.run(cds.ql.DELETE.from(table).where({ load_id, company_code: 'S003' }));
      }
    }
    // A warning about rows that were counted leaves out nothing.
    await db.run(INSERT.into('jod.core.InvoiceNotes').entries({ load_id, company_code: 'S003', kind: 'flagged', reason: 'a warning', items: 1 }));
    assert.deepEqual((await summary('bob', "companies='all'")).body.no_activity, ['S003']);
  } finally {
    await db.run(cds.ql.DELETE.from('jod.core.InvoiceNotes').where({ load_id, company_code: 'S003' }));
    await record({ plan: header.plan, state: header.state });
  }
});

// AUD-18: chosen on its own, a company with no invoices still read as "not published". It stays 424, as there are no
// figures, and the refusal names the companies that pass the same rule. No other company is ever named.
test('the refusal names chosen companies with no invoices, and no company that is not proven or not visible', async () => {
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: 1 }));
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id }));
  const record = (change) => db.run(cds.ql.UPDATE('jod.load.LoadHeader').set(change).where({ load_id }));
  const refused = async (user, path) => {
    const { status, body } = await get(user, path);
    return [status, body.error.code, body.error['@jod.no_activity']];
  };
  const unnamed = [424, 'SourceNotPublished', undefined];
  try {
    await record({ plan: 'loader', state: 'complete' });
    for (const path of ["summary(companies='S003')", "headline(companies='S003')",
      "supplierSpend(companies='S003',expected_version=1)", 'Lines?companies=S003', 'Lines/$count?companies=S003']) {
      assert.deepEqual(await refused('bob', path), [424, 'SourceNotPublished', ['S003']], path);
    }
    // Beside one that was not loaded, only the one with no invoices is named; alone, the other is not.
    assert.deepEqual(await refused('dave', "summary(companies='all')"), [424, 'SourceNotPublished', ['S003']]);
    assert.deepEqual(await refused('dave', "summary(companies='Z999')"), unnamed);
    // A company the caller does not hold: not named for "all", and asking for it says nothing about it.
    assert.deepEqual(await refused('erin', "summary(companies='all')"), unnamed);
    assert.deepEqual(await refused('erin', "summary(companies='S003')"), [403, '403', undefined]);
    // Invoices left out by the build, or a load that did not complete: no claim.
    const note = { load_id, company_code: 'S003', kind: 'excluded', reason: 'left out by a check', items: 1 };
    await db.run(INSERT.into('jod.core.InvoiceNotes').entries(note));
    try {
      assert.deepEqual(await refused('bob', "summary(companies='S003')"), unnamed);
    } finally {
      await db.run(cds.ql.DELETE.from('jod.core.InvoiceNotes').where({ load_id, company_code: 'S003' }));
    }
    await record({ state: 'loading' });
    assert.deepEqual(await refused('bob', "summary(companies='S003')"), unnamed);
  } finally {
    await record({ plan: header.plan, state: header.state });
  }
});

test('half a date range, or a reversed one, is refused', async () => {
  assert.equal((await summary('bob', "companies='all',date_from=2026-01-01")).status, 400);
  assert.equal((await summary('bob', "companies='all',date_from=2026-02-01,date_to=2026-01-01")).status, 400);
});

test('rows and card follow the live version only', async () => {
  await publish();
  assert.equal(Number((await get('bob', 'Lines/$count?companies=all')).body), 6);
  assert.deepEqual((await get('bob', 'Lines?companies=all&$apply=groupby((version))')).body.value, [{ version: 2 }]);
  assert.equal((await summary('bob', "companies='all'")).body.version, 2);
});
