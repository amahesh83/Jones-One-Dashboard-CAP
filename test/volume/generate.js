// Writes a SQLite file with RAW rows at FY2025 size (counts from docs/qas-fy2025-source-counts-2026-12-14.md). The rows are not consistent
// business data: they exist to be READ at real size. Usage: node test/volume/generate.js <file>
import { rmSync } from 'node:fs';
import cds from '@sap/cds';

const file = process.argv[2];
if (!file) throw new Error('usage: node test/volume/generate.js <file>');
rmSync(file, { force: true });

// Rows per table (full FY2025: docs/qas-fy2025-source-counts-2026-12-14.md). EKBE counts both kinds; the builds read only some of them.
export const COUNTS = {
  T001: 25, TCURX: 200, TBSL: 150, BKPF: 369_700, BSIK: 12_609, BSAK: 275_829, RBKP: 116_134, RSEG: 369_625, RBCO: 369_625,
  EKKO: 66_000, EKPO: 306_896, EKKN: 306_902, EKET: 306_896, EKBE: 711_702,
};

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: file } });
db.model = cds.compile.for.nodejs(model);
const { INSERT } = cds.ql;
const load_id = '00000000-0000-4000-8000-000000000001';
await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'qas-extract', client: '300', loaded_at: new Date().toISOString() }));

const FIXED = { MANDT: '300', GJAHR: '2025', RCLNT: '300' };
for (const [table, count] of Object.entries(COUNTS)) {
  const elements = db.model.definitions[`jod.raw.${table}`].elements;
  const names = Object.keys(elements).filter((n) => n !== 'load_id' && n !== 'source');
  const candidates = names.filter((n) => elements[n].key && !(n in FIXED));
  const counter = candidates.find((n) => n !== 'BUKRS') ?? candidates[0];   // the key that runs 0, 1, 2 ... so every row is unique
  for (let from = 0; from < count; from += 5000) {
    const rows = [];
    for (let i = from; i < Math.min(count, from + 5000); i++) {
      const row = { load_id, source: 'qas-extract' };
      for (const n of names) {
        if (n in FIXED) row[n] = FIXED[n];
        else if (/(DAT|DT|DATE)$/.test(n) && (elements[n].length ?? 8) === 8) row[n] = '20250115';
        else if (/^(NETWR|NETPR|PEINH|MENGE|WRBTR|DMBTR|WEMNG|BPMNG|RMWWR|WREBTR|SHKZG|MWSKZ)$/.test(n)) row[n] = n === 'SHKZG' ? 'S' : '1';
        else if (n === 'BSTYP') row[n] = 'F';
        else if (elements[n].type === 'cds.String' && elements[n].length === 1) row[n] = '';   // indicators and flags: blank
        else if (n === 'WAERS') row[n] = 'EUR';
        else if (n === 'CURRDEC') row[n] = '2';
        else if (n === 'VGABE') row[n] = i % 2 ? '1' : '2';   // half goods receipts, half invoice receipts, as in EKBE
        else if (n === 'BUKRS' && n !== counter) row[n] = 'S001';
        else if (n === counter) row[n] = String(i).padStart(Math.min(elements[n].length ?? 10, 10), '0');
        else if (elements[n].key) row[n] = '001';
        else if (elements[n].type === 'cds.String') row[n] = 'abcdefgh'.slice(0, elements[n].length ?? 8);
      }
      if (table === 'TCURX' && i === 0) row.CURRKEY = 'EUR';
      if (table === 'T001' && i === 0) row.BUKRS = 'S001';   // the company every document names
      if ((table === 'RSEG' || table === 'RBCO') && 'BELNR' in row) {   // invoice items belong to an invoice header
        row.BELNR = String(i % COUNTS.RBKP).padStart(10, '0');
        row.BUZEI = String(Math.floor(i / COUNTS.RBKP) + 1).padStart(6, '0');
      }
      if (table !== 'EKKO' && 'EBELN' in row && 'EBELP' in row) {   // PO items, account assignments, schedule lines and history belong to a PO header
        row.EBELN = String(i % COUNTS.EKKO).padStart(10, '0');
        row.EBELP = String(Math.floor(i / COUNTS.EKKO) + 1).padStart(5, '0');
      }
      rows.push(row);
    }
    await db.run(INSERT.into(`jod.raw.${table}`).entries(rows));
  }
  console.log(`${table}: ${count}`);
}
