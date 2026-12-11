// The synthetic load: load/synthetic/<scenario> plus masters into RAW, in one transaction.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import cds from '@sap/cds';

export const SCENARIOS = ['invoiced', 'non-po', 'purchasing', 'payments', 'down-payments', 'refused'] as const;
export type Scenario = (typeof SCENARIOS)[number];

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

function tables(scenario: Scenario): Map<string, { columns: string[]; rows: Row[] }> {
  const found = new Map<string, { columns: string[]; rows: Row[] }>();
  for (const folder of ['masters', scenario]) {
    const url = new URL(`./synthetic/${folder}/`, import.meta.url);
    for (const file of readdirSync(url).sort()) {
      found.set(file.replace(/\.csv$/, ''), parseCsv(readFileSync(new URL(file, url), 'utf8')));
    }
  }
  return found;
}

// Returns the new load id. Source and client are set here and nowhere else.
export async function loadSynthetic(db: any, scenario: Scenario): Promise<string> {
  if (!SCENARIOS.includes(scenario)) throw new Error('Unknown synthetic scenario');
  const load_id = randomUUID();
  const source = 'synthetic';
  const { INSERT } = (cds as any).ql;
  await db.tx(async (tx: any) => {
    await tx.run(INSERT.into('jod.raw.Loads').entries({ load_id, source, client: '300', loaded_at: new Date().toISOString() }));
    for (const [table, { columns, rows }] of tables(scenario)) {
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
