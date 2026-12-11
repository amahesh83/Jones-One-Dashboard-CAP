// Writes the audit trail. Callers await it before answering: no record, no data.
import { createHash, randomUUID } from 'node:crypto';
import cds from '@sap/cds';

async function add(db: any, entry: Record<string, unknown>): Promise<void> {
  await db.run((cds as any).ql.INSERT.into('jod.audit.Events')
    .entries({ ID: randomUUID(), at: new Date().toISOString(), ...entry }));
}

export function recordQuery(db: any, user_id: string, subject: string, filter: string): Promise<void> {
  return add(db, { user_id, action: 'query', subject, filter: filter.slice(0, 2000) });
}

export function recordExport(
  db: any, user_id: string, subject: string, filter: Record<string, unknown>, row_count: number, version: number,
): Promise<void> {
  // Keys sorted, so the same filter always has the same hash.
  const text = JSON.stringify(filter, Object.keys(filter).sort());
  const filter_hash = createHash('sha256').update(text).digest('hex');
  return add(db, { user_id, action: 'export', subject, filter_hash, row_count, version });
}
