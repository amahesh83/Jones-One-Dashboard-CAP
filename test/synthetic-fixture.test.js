import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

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
  RBKP: 'MANDT BELNR GJAHR', RSEG: 'MANDT BELNR GJAHR BUZEI', RBCO: 'MANDT BELNR GJAHR BUZEI COBL_NR',
  BKPF: 'MANDT BUKRS BELNR GJAHR', BSEG: 'MANDT BUKRS BELNR GJAHR BUZEI',
  BSIK: 'MANDT BUKRS BELNR GJAHR BUZEI', BSAK: 'MANDT BUKRS BELNR GJAHR BUZEI',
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

test('synthetic data holds no business identifiers', () => {
  const allowed = {
    MANDT: /^(100|300)$/, BUKRS: /^S00[1-4]$/, LIFNR: /^00009000\d\d$/,
    NAME1: /^Synthetic Supplier \d\d$/, BUTXT: /^Synthetic Company \d\d$/,
  };
  for (const { folder, name, rows } of tables) {
    for (const row of rows) {
      for (const [field, pattern] of Object.entries(allowed)) {
        if (field in row) assert.match(row[field], pattern, `${folder}/${name} ${field}`);
      }
    }
  }
});

test('every table with a client also holds a row of another client', () => {
  for (const { folder, name, columns, rows } of tables) {
    if (columns.includes('MANDT')) assert.ok(rows.some((r) => r.MANDT === '100'), `${folder}/${name} has no client 100 row`);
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
