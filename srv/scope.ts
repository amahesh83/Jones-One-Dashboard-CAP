// Company scope. A user sees only the companies listed for them, on every read. There is no default:
// each read names its companies, and "all the ones I can access" has to be asked for (A58).
import cds from '@sap/cds';
import { heldCompanies } from './access.ts';

// `annotations` are '@...' properties: the only extra ones an OData error body carries.
export function refuse(status: number, message: string, code = String(status), annotations: object = {}): never {
  throw Object.assign(new Error(message), { status, statusCode: status, code }, annotations);
}

// Read from the table on every request, so removing access takes effect at once. A super admin (decision 29) also
// holds every company in the live data; everyone else holds only their own rows.
export async function chosenCompanies(db: any, user_id: string, choice: unknown): Promise<string[]> {
  const allowed = await heldCompanies(db, user_id);
  if (!allowed.length) refuse(403, 'No company access');
  if (typeof choice !== 'string' || !choice) refuse(400, 'Choose companies: companies=<codes> or companies=all');
  if (choice === 'all') return allowed;
  const asked = [...new Set((choice as string).split(','))];
  if (!asked.every((code) => allowed.includes(code))) refuse(403, 'No access to a chosen company');
  return asked;
}

// Company names go only to these roles: admins only until UAT (decision 14).
export const namesAllowed = (user: any): boolean =>
  ((cds as any).env.jod?.names_roles ?? ['DASH_Admin']).some((role: string) => user.is(role));

// Code to name, as the load's own SAP client has it; empty for a user who may not see names.
export async function companyNames(db: any, user: any, load_id: string): Promise<Map<string, string>> {
  if (!namesAllowed(user)) return new Map();
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  const rows = await db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client }));
  return new Map(rows.map((r: { BUKRS: string; BUTXT: string }) => [r.BUKRS, r.BUTXT]));
}

// Company local (ISO) currency from the same published load and SAP client as the names.
// Currency metadata is not restricted like names; only the caller's own companies are listed.
export async function companyCurrencies(db: any, load_id: string): Promise<Map<string, string>> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) return new Map();
  const rows = await db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client }));
  return new Map(rows
    .filter((r: { BUKRS?: string; WAERS?: string }) => r.BUKRS && r.WAERS)
    .map((r: { BUKRS: string; WAERS: string }) => [r.BUKRS, r.WAERS]));
}

// Adds a filter to the innermost SELECT, which is the one that reads the table.
// The caller's own filter stays in brackets, so an `or` in it cannot widen the result.
export function limit(query: any, column: string, values: Array<string | number>): void {
  let select = query.SELECT;
  while (select.from?.SELECT) select = select.from.SELECT;
  const filter = [{ ref: [column] }, 'in', { list: values.map((val) => ({ val })) }];
  select.where = select.where?.length ? [{ xpr: select.where }, 'and', ...filter] : filter;
}
