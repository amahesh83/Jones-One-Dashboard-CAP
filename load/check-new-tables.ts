// One question per new source table, asked after a deploy and before the load: may the source user read a row of it?
// Reads at most one row from each and prints the table name with "yes" or "no", nothing else. Run it as a one-off task:
//   cf run-task jod-srv --command "node load/check-new-tables.ts"
// Exit code 0: every table the load needs said yes. 2: at least one said no, so do not start the load.
// USR21 and ADR6 hold only the creators' e-mail addresses, so a "no" there does not stop the load.
import { pathToFileURL } from 'node:url';
import cds from '@sap/cds';
import { relationFor } from './loader.ts';
import { selectRows } from './sql.ts';

export const CHECKS: { table: string; client: string; needed: boolean }[] = [
  ...['CABN', 'AUSP', 'KNA1', 'SKAT', 'TCURR', 'TCURV', 'PROJ', 'PRPS', 'RPSCO', 'SETHEADER', 'SETHEADERT', 'SETNODE', 'SETLEAF', 'CSKU'].map((table) => ({ table, client: 'MANDT', needed: true })),
  { table: 'USR21', client: 'MANDT', needed: false },
  { table: 'ADR6', client: 'CLIENT', needed: false },
];

export async function checkNewTables(
  db: any, client = '300', source: { relations?: Record<string, string>; schema?: string } = {},
): Promise<{ lines: string[]; ready: boolean }> {
  const lines: string[] = [];
  let ready = true;
  for (const check of CHECKS) {
    let yes = false;
    try {
      const rows = await selectRows(db,
        `SELECT ${check.client} AS c FROM ${relationFor(check.table, source.relations, source.schema)} WHERE ${check.client} = ? LIMIT 1`,
        ['c'], [client]);
      yes = rows.length > 0;
    } catch {
      // Not readable. The message is not printed: it can name systems and users.
    }
    ready &&= yes || !check.needed;
    lines.push(`${check.table} ${yes ? 'yes' : 'no'}`);
  }
  return { lines, ready };
}

// Development has db/ sources; the packaged production app (gen/srv) has srv/csn.json and no db/ folder.
async function loadModel(): Promise<any> {
  try {
    return await (cds as any).load('db');
  } catch (error) {
    if ((error as any)?.code !== 'MODEL_NOT_FOUND') throw error;
    return await (cds as any).load('srv');
  }
}

export async function main(): Promise<number> {
  (cds as any).model = (cds as any).compile.for.nodejs(await loadModel());
  const db = await (cds as any).connect.to('db');
  const { runConfig } = await import('../srv/run-service.ts');
  const { client, relations, schema } = runConfig().load;
  const { lines, ready } = await checkNewTables(db, client, { relations, schema });
  process.stdout.write(`${lines.join('\n')}\n`);
  return ready ? 0 : 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main());
