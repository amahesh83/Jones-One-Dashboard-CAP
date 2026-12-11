// Company scope. A user sees only the companies listed for them, on every read. There is no default:
// each read names its companies, and "all the ones I can access" has to be asked for (A58).
import cds from '@sap/cds';

export function refuse(status: number, message: string, code = String(status)): never {
  throw Object.assign(new Error(message), { status, statusCode: status, code });
}

// Read from the table on every request, so removing access takes effect at once.
export async function chosenCompanies(db: any, user_id: string, choice: unknown): Promise<string[]> {
  const rows = await db.run((cds as any).ql.SELECT.from('jod.access.UserCompanies').where({ user_id }));
  const allowed: string[] = rows.map((r: { company_code: string }) => r.company_code).sort();
  if (!allowed.length) refuse(403, 'No company access');
  if (typeof choice !== 'string' || !choice) refuse(400, 'Choose companies: companies=<codes> or companies=all');
  if (choice === 'all') return allowed;
  const asked = [...new Set((choice as string).split(','))];
  if (!asked.every((code) => allowed.includes(code))) refuse(403, 'No access to a chosen company');
  return asked;
}

// Adds a filter to the innermost SELECT, which is the one that reads the table.
// The caller's own filter stays in brackets, so an `or` in it cannot widen the result.
export function limit(query: any, column: string, values: Array<string | number>): void {
  let select = query.SELECT;
  while (select.from?.SELECT) select = select.from.SELECT;
  const filter = [{ ref: [column] }, 'in', { list: values.map((val) => ({ val })) }];
  select.where = select.where?.length ? [{ xpr: select.where }, 'and', ...filter] : filter;
}
