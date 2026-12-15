// Runs one build against the file made by generate.js and prints one JSON line with the peak resident memory.
// Usage: node [--max-old-space-size=N] test/volume/measure.js <file> invoiced|paid|ledger
import cds from '@sap/cds';
import { buildInvoiced } from '../../srv/core-invoiced.ts';
import { buildPaid } from '../../srv/core-paid.ts';
import { poLedger } from '../../srv/po-ledger.ts';

const [file, which] = process.argv.slice(2);
const model = await cds.load('db');
cds.model = model;
cds.env.requires.db = { kind: 'sqlite', credentials: { url: file } };
const db = await cds.connect.to('db');
const load_id = '00000000-0000-4000-8000-000000000001';
const run = { invoiced: () => buildInvoiced(db, load_id), paid: () => buildPaid(db, load_id), ledger: () => poLedger(db, load_id, '2025') }[which];
if (!run) throw new Error('which is invoiced, paid or ledger');
let ended = 'finished';
const started = Date.now();
try { await run(); } catch (error) {
  // The synthetic rows are not consistent, so a build usually stops on a data rule AFTER it has read its tables. The peak is reached by the reads.
  ended = `stopped after reading: ${String(error?.message ?? error).slice(0, 100)}`;
}
console.log(JSON.stringify({ which, ended, seconds: Math.round((Date.now() - started) / 100) / 10, peak_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024) }));
