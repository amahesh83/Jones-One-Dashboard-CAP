import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';

const root = new URL('../load/synthetic/', import.meta.url);
const folders = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const tables = folders.flatMap((folder) => readdirSync(new URL(`${folder}/`, root)).map((file) => {
  const [header, ...lines] = readFileSync(new URL(`${folder}/${file}`, root), 'utf8').trim().split(/\r?\n/);
  const columns = header.split(',');
  const rows = lines.map((line) => {
    const cells = line.split(',');
    assert.equal(cells.length, columns.length, `${folder}/${file}: ${line}`);
    return Object.fromEntries(cells.map((cell, index) => [columns[index], cell]));
  });
  return { folder, name: file.replace(/\.csv$/, ''), columns, rows };
}));

const keys = {
  T001: 'MANDT BUKRS', TCURX: 'CURRKEY', LFA1: 'MANDT LIFNR', TBSL: 'MANDT BSCHL',
  T074T: 'MANDT SPRAS KOART SHBKZ', MSEG: 'MANDT MBLNR MJAHR ZEILE',
  RBKP: 'MANDT BELNR GJAHR', RSEG: 'MANDT BELNR GJAHR BUZEI', RBCO: 'MANDT BELNR GJAHR BUZEI COBL_NR',
  BKPF: 'MANDT BUKRS BELNR GJAHR', BSEG: 'MANDT BUKRS BELNR GJAHR BUZEI',
  BSIK: 'MANDT BUKRS BELNR GJAHR BUZEI', BSAK: 'MANDT BUKRS BELNR GJAHR BUZEI',
  BSID: 'MANDT BUKRS BELNR GJAHR BUZEI', BSAD: 'MANDT BUKRS BELNR GJAHR BUZEI',
  EKKO: 'MANDT EBELN', EKPO: 'MANDT EBELN EBELP', EKBE: 'MANDT EBELN EBELP ZEKKN VGABE GJAHR BELNR BUZEI',
  EKKN: 'MANDT EBELN EBELP ZEKKN', EKET: 'MANDT EBELN EBELP ETENR', TCURF: 'MANDT KURST FCURR TCURR GDATU',
  SAPPCE_TDPC01: 'MANDT BUKRS DPCNR', SAPPCE_TDPC20: 'MANDT BUKRS DPCNR DCPNR DPNRB',
  SAPPCE_TDPC21: 'MANDT BUKRS DPCNR DCPNR DPNRB DPNRS',
};

test('synthetic data holds every table with unique SAP keys', () => {
  assert.deepEqual([...new Set(tables.map((t) => t.name))].sort(), Object.keys(keys).sort());
  for (const { folder, name, columns, rows } of tables) {
    const key = keys[name].split(' ');
    assert.ok(key.every((field) => columns.includes(field)), `${folder}/${name} lacks a key field`);
    assert.equal(new Set(rows.map((row) => key.map((field) => row[field]).join('|'))).size, rows.length, `${folder}/${name} repeats a key`);
  }
});

// The blank-field pack plants blanks only in WAERS, BEDAT and LIFNR, the three columns the exact
// inventory below covers. Other blank columns of the pack (HSWAE, BLART) are pinned by the load test,
// not by that inventory. The identifier patterns still apply to every non-blank value, in every folder.
const plantedBlank = (folder, field, value) => folder === 'blank-fields' && ['WAERS', 'BEDAT', 'LIFNR'].includes(field) && value === '';

test('synthetic data holds no business identifiers', () => {
  const allowed = {
    MANDT: /^(100|300)$/, BUKRS: /^S00[1-4]$/, LIFNR: /^00009000\d\d$/, KUNNR: /^00008000\d\d$/,
    NAME1: /^Synthetic Supplier \d\d$/, BUTXT: /^Synthetic Company \d\d$/,
  };
  for (const { folder, name, rows } of tables) {
    for (const row of rows) {
      for (const [field, pattern] of Object.entries(allowed)) {
        if (field in row && !plantedBlank(folder, field, row[field])) assert.match(row[field], pattern, `${folder}/${name} ${field}`);
      }
    }
  }
});

test('only the blank-field pack holds a blank currency, PO date or vendor', () => {
  const found = [];
  for (const { folder, name, rows } of tables) {
    for (const row of rows) {
      for (const field of ['WAERS', 'BEDAT', 'LIFNR']) {
        if (field in row && row[field] === '') found.push(`${folder}/${name} ${field}`);
      }
    }
  }
  assert.deepEqual(found.sort(), [
    'blank-fields/BSIK WAERS',
    'blank-fields/EKKO BEDAT',
    'blank-fields/EKKO LIFNR',
    'blank-fields/EKKO WAERS',
  ]);
});

test('the blank-field pack carries the full column set of every table it holds', () => {
  for (const { folder, name, columns } of tables.filter((t) => t.folder === 'blank-fields')) {
    const fullest = tables.filter((t) => t.folder !== 'blank-fields' && t.name === name)
      .sort((a, b) => b.columns.length - a.columns.length)[0];
    assert.deepEqual(columns, fullest.columns, `${folder}/${name}`);
  }
});

// A PO that only plants a blank elsewhere (currency, date) is skipped. Every other PO must be
// valuable: the factor pair is the PO currency to the company currency, valid on the PO date
// (TCURF stores the date inverted).
test('every PO with a usable currency and date has the TCURF factor that values it', () => {
  const rows = (folder, name) => tables.find((t) => t.folder === folder && t.name === name).rows;
  const companies = new Map(rows('masters', 'T001').filter((r) => r.MANDT === '300').map((r) => [r.BUKRS, r.WAERS]));
  const validOn = (GDATU) => {
    const iso = String(99_999_999 - Number(GDATU)).padStart(8, '0');
    return `${iso.slice(0, 4)}-${iso.slice(4, 6)}-${iso.slice(6, 8)}`;
  };
  for (const po of rows('blank-fields', 'EKKO').filter((r) => r.MANDT === '300')) {
    // DQ-1 (blank WAERS) and DQ-7 (blank or 00000000 BEDAT) are the planted cases that cannot be valued.
    if (po.WAERS === '' || !/^\d{8}$/.test(po.BEDAT) || po.BEDAT === '00000000') continue;
    const local = companies.get(po.BUKRS);
    const date = `${po.BEDAT.slice(0, 4)}-${po.BEDAT.slice(4, 6)}-${po.BEDAT.slice(6, 8)}`;
    if (po.WAERS === local) continue;
    const factor = rows('blank-fields', 'TCURF').some((f) => f.MANDT === '300' && f.KURST === 'M'
      && f.FCURR === po.WAERS && f.TCURR === local && validOn(f.GDATU) <= date);
    assert.ok(factor, `${po.EBELN}: no ${po.WAERS}->${local} factor valid on ${date}`);
  }
});

// The control PO is only a control if every line has a receipt and no receipt carries a planted
// history-currency defect; the DQ-3 rows live on their own PO.
test('the blank-field control PO has a company-currency receipt for every line', () => {
  const rows = (name) => tables.find((t) => t.folder === 'blank-fields' && t.name === name).rows.filter((r) => r.MANDT === '300');
  const items = rows('EKPO').filter((r) => r.EBELN === '4500000020');
  const receipts = rows('EKBE').filter((r) => r.EBELN === '4500000020' && r.VGABE === '1');
  assert.deepEqual(items.map((r) => r.EBELP).sort(), receipts.map((r) => r.EBELP).sort(), 'one receipt per control line');
  for (const receipt of receipts) assert.equal(receipt.HSWAE, 'JPY', `control receipt ${receipt.BELNR} is in company currency`);
});

test('every table with a client also holds a row of another client', () => {
  for (const { folder, name, columns, rows } of tables) {
    if (columns.includes('MANDT')) assert.ok(rows.some((r) => r.MANDT === '100'), `${folder}/${name} has no client 100 row`);
  }
});

test('customer items (BSID/BSAD) carry only the columns SAP has on those tables', async () => {
  const expected = [
    'MANDT', 'BUKRS', 'BELNR', 'GJAHR', 'BUZEI',
    'KUNNR', 'UMSKZ', 'AUGDT', 'AUGBL', 'BSCHL', 'SHKZG', 'WAERS', 'WRBTR', 'DMBTR',
  ];
  const model = await cds.load('db');
  for (const name of ['BSID', 'BSAD']) {
    const entityColumns = Object.keys(model.definitions[`jod.raw.${name}`].elements)
      .filter((column) => column !== 'load_id' && column !== 'source');
    assert.deepEqual(entityColumns.sort(), [...expected].sort(), `jod.raw.${name}`);
    const fixtureColumns = tables.filter((t) => t.name === name).flatMap((t) => t.columns);
    for (const column of fixtureColumns) assert.ok(expected.includes(column), `${name}.csv has ${column}`);
    assert.deepEqual([...new Set(fixtureColumns)].sort(), [...expected].sort(), `${name}.csv columns`);
  }
});

test('the refused load stands alone, so each refusal is reached', () => {
  const own = (name) => tables.find((t) => t.folder === 'refused' && t.name === name).rows.filter((r) => r.MANDT === '300');
  for (const line of own('EKPO')) assert.ok(own('EKKO').some((h) => h.EBELN === line.EBELN), 'EKPO line without a header');
  for (const header of own('RBKP')) {
    assert.ok(own('RSEG').some((l) => l.BELNR === header.BELNR && own('EKKO').some((h) => h.EBELN === l.EBELN)), 'invoice without a PO line');
    assert.ok(own('EKBE').some((e) => e.BELNR === header.BELNR && e.BUDAT === header.BUDAT), 'invoice without a PO history line');
  }
});

test('every parity pitfall has a row', () => {
  const cases = [
    ['rate boundary', 'purchasing', 'EKKO', (r) => r.WAERS === 'JPY' && r.BEDAT === '20260301'],
    ['parked invoice', 'invoiced', 'RBKP', (r) => r.RBSTAT !== '5'],
    ['vendor line from invoice verification', 'invoiced', 'BKPF', (r) => r.AWTYP === 'RMRP'],
    ['special G/L line', 'invoiced', 'BSIK', (r) => r.UMSKZ !== ''],
    ['empty clearing date', 'invoiced', 'BSIK', (r) => r.AUGDT === '00000000'],
    ['non-PO G/L line', 'non-po', 'RBCO', (r) => r.BELNR === '5100000009'],
    ['deleted PO line', 'purchasing', 'EKPO', (r) => r.LOEKZ === 'L'],
    ['return line', 'purchasing', 'EKPO', (r) => r.RETPO === 'X'],
    ['receipt reversal', 'purchasing', 'EKBE', (r) => r.VGABE === '1' && r.SHKZG === 'H'],
    ['indirect exchange rate', 'purchasing', 'EKKO', (r) => r.WKURS.startsWith('-')],
    ['missing exchange rate', 'purchasing', 'EKKO', (r) => Number(r.WKURS) === 0],
    ['split account assignment', 'purchasing', 'EKKN', (r) => r.ZEKKN === '03'],
    ['payment reversal', 'payments', 'BKPF', (r) => r.BLART === 'ZP' && r.STBLG !== ''],
    ['bank-stage document', 'payments', 'BKPF', (r) => r.BLART === 'ZR'],
    ['down-payment reversal', 'down-payments', 'SAPPCE_TDPC20', (r) => r.DOC_STAT === '4'],
    ['unknown deletion indicator', 'refused', 'EKPO', (r) => !['', 'L', 'S'].includes(r.LOEKZ)],
    ['empty posting date', 'refused', 'RBKP', (r) => r.BUDAT === '00000000'],
  ];
  for (const [label, folder, name, matches] of cases) {
    const found = tables.find((t) => t.folder === folder && t.name === name)?.rows.some(matches);
    assert.ok(found, `no row for: ${label}`);
  }
});

// The blank-field pack is shared infrastructure for the F4-F7 acceptance tests. This pins what the
// loader actually stores: a blank in a String column stays '', and a blank amount (a Decimal column)
// becomes null (load/synthetic.ts). A literal '' amount for the STOP tests is made later by direct
// SQL mutation, not by this pack.
test('the blank-field pack loads with its planted blanks', async () => {
  const model = await cds.load('db');
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  const load_id = await loadSynthetic(db, 'blank-fields');
  const read = (table) => db.run(cds.ql.SELECT.from(`jod.raw.${table}`).where({ load_id }));

  const counts = {};
  for (const table of ['EKKO', 'EKPO', 'EKBE', 'BKPF', 'BSIK', 'BSAK', 'TCURF']) counts[table] = (await read(table)).length;
  assert.deepEqual(counts, { EKKO: 9, EKPO: 10, EKBE: 5, BKPF: 6, BSIK: 3, BSAK: 4, TCURF: 3 });

  const po = async (EBELN) => (await read('EKKO')).find((row) => row.EBELN === EBELN);
  assert.equal((await po('4500000020')).WAERS, 'BHD', 'the control PO currency');
  assert.equal((await po('4500000021')).WAERS, '', 'blank PO currency (DQ-1)');
  assert.equal((await po('4500000022')).LIFNR, '', 'blank PO vendor (DQ-6)');
  assert.equal((await po('4500000023')).BEDAT, '00000000', 'SAP blank date (DQ-7)');
  assert.equal((await po('4500000024')).BEDAT, '', 'blank PO date (DQ-7)');
  assert.equal((await po('4500000025')).WAERS, 'SEK', 'a currency with no TCURX row (DQ-4)');

  const receipts = (await read('EKBE')).filter((r) => r.MANDT === '300');
  assert.deepEqual(receipts.filter((r) => r.EBELN === '4500000020').map((r) => r.HSWAE).sort(),
    ['JPY', 'JPY'], 'control receipts are in company currency');
  assert.deepEqual(receipts.filter((r) => r.EBELN === '4500000027').map((r) => r.HSWAE).sort(),
    ['', 'BHD'], 'blank and mismatched history currency (DQ-3)');

  const [amount] = (await read('EKPO')).filter((r) => r.EBELN === '4500000026');
  assert.equal(amount.NETWR, null, "a blank amount is null after load, not 0 and not ''");

  assert.equal((await read('BSIK')).find((r) => r.BELNR === '5100000041').WAERS, '', 'blank vendor-line currency (DQ-2)');
  assert.equal((await read('BKPF')).find((r) => r.BELNR === '1500000041').BLART, '', 'blank payment document type (DQ-8)');
  for (const table of ['EKKO', 'EKPO', 'EKBE', 'BKPF', 'BSIK', 'BSAK', 'TCURF']) {
    assert.ok((await read(table)).some((row) => row.MANDT === '100'), `${table} holds a client 100 row`);
  }
});
