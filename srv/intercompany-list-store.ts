// What the two intercompany lists (accounts and group partners) share: a version that does not depend on the order, and
// replacing a whole list with an audit row in the caller's transaction, so that they stand or fall together.
import { createHash } from 'node:crypto';
import cds from '@sap/cds';
import { recordAdminChange } from './audit.ts';

/** The same entries always give the same version, whatever their order; an empty list has none. */
export function listVersionOf<Row>(rows: Row[], keyOf: (row: Row) => string, content: (row: Row) => string): string {
  if (!rows.length) return '';
  const sorted = [...rows].sort((left, right) => (keyOf(left) < keyOf(right) ? -1 : keyOf(left) > keyOf(right) ? 1 : 0));
  return createHash('sha256').update(sorted.map(content).join('\n')).digest('hex').slice(0, 16);
}

// The document types of migration entries are an admin setting; a report names the list it was built with by this.
export const migrationListVersion = (types: string[]): string => listVersionOf(types, (type) => type, (type) => type);

interface Replacement<Row> {
  table: string;
  audit: string; // the subject of the audit row
  counted: string; // what the audit row counts: accounts or numbers
  next: Row[];
  before: (Row & { changed_by: string; changed_at: string })[];
  keyOf: (row: Row) => string;
  content: (row: Row) => string;
  version: (rows: Row[]) => string;
}

/** Replaces the whole list. An entry that did not change keeps who last changed it and when. */
export async function replaceWhole<Row extends object>(db: any, actor: string, list: Replacement<Row>) {
  const { next, before, keyOf, content } = list;
  const { INSERT, DELETE } = (cds as any).ql;
  const old = new Map(before.map((row) => [keyOf(row), row]));
  const now = new Date().toISOString();
  let added = 0;
  let changed = 0;
  const entries = next.map((row) => {
    const was = old.get(keyOf(row));
    if (was && content(was) === content(row)) return { ...row, changed_by: was.changed_by, changed_at: was.changed_at };
    if (was) changed += 1;
    else added += 1;
    return { ...row, changed_by: actor, changed_at: now };
  });
  const kept = new Set(next.map(keyOf));
  const removed = before.filter((row) => !kept.has(keyOf(row))).length;
  const version = list.version(next);
  if (!added && !changed && !removed) return { added, changed, removed, version };
  await db.run(DELETE.from(list.table));
  await db.run(INSERT.into(list.table).entries(entries));
  await recordAdminChange(db, actor, list.audit, {
    before: { [list.counted]: before.length, version: list.version(before) },
    after: { [list.counted]: next.length, version, added, changed, removed },
  });
  return { added, changed, removed, version };
}
