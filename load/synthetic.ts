// The synthetic load: load/synthetic/<scenario> plus masters into RAW, in one transaction.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import cds from '@sap/cds';

// A scenario is a folder under load/synthetic/ next to the shared masters; adding a folder adds one.
// What scenarios() lists is exactly what loadSynthetic accepts: lowercase letters, digits and dashes.
export type Scenario = string;
const ROOT = new URL('./synthetic/', import.meta.url);
// A folder URL without its closing slash would make `new URL('masters/', root)` resolve beside it, so every
// function that takes a root puts the slash on once, here, and then lists and reads that same URL.
const folder = (root: URL): URL => new URL(root.href.endsWith('/') ? root.href : `${root.href}/`);
const listed = (base: URL): string[] => readdirSync(base, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== 'masters' && /^[a-z0-9-]+$/.test(entry.name))
  .map((entry) => entry.name).sort();
export const scenarios = (root: URL = ROOT): string[] => listed(folder(root));

export type Row = Record<string, string>;

// Synthetic CSV has no quoting: a cell never holds a comma or a line break.
export function parseCsv(text: string): { columns: string[]; rows: Row[] } {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const columns = header.split(',');
  const rows = lines.map((line) => {
    const cells = line.split(',');
    if (cells.length !== columns.length) throw new Error(`Malformed synthetic row: ${line}`);
    return Object.fromEntries(cells.map((cell, index) => [columns[index], cell]));
  });
  return { columns, rows };
}

function tables(scenario: Scenario, base: URL): Map<string, { columns: string[]; rows: Row[] }> {
  const found = new Map<string, { columns: string[]; rows: Row[] }>();
  for (const name of ['masters', scenario]) {
    const url = new URL(`${name}/`, base);
    for (const file of readdirSync(url).sort()) {
      found.set(file.replace(/\.csv$/, ''), parseCsv(readFileSync(new URL(file, url), 'utf8')));
    }
  }
  return found;
}

// Returns the new load id. Source and client are set here and nowhere else.
export async function loadSynthetic(db: any, scenario: Scenario, root: URL = ROOT): Promise<string> {
  const base = folder(root);
  if (!listed(base).includes(scenario)) throw new Error('Unknown synthetic scenario');
  const load_id = randomUUID();
  const source = 'synthetic';
  const { INSERT } = (cds as any).ql;
  await db.tx(async (tx: any) => {
    await tx.run(INSERT.into('jod.raw.Loads').entries({ load_id, source, client: '300', loaded_at: new Date().toISOString() }));
    for (const [table, { columns, rows }] of tables(scenario, base)) {
      const elements = db.model.definitions[`jod.raw.${table}`]?.elements;
      const unknown = elements ? columns.filter((column) => !elements[column]) : columns;
      if (unknown.length) throw new Error(`RAW has no ${table} column ${unknown.join(', ')}`);
      const entries = rows.map((row) => ({
        ...Object.fromEntries(columns.map((column) => [
          column, row[column] === '' && elements[column].type !== 'cds.String' ? null : row[column],
        ])),
        load_id,
        source,
      }));
      await tx.run(INSERT.into(`jod.raw.${table}`).entries(entries));
    }
  });
  return load_id;
}
