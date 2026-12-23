// Writes the audit trail. Callers await it before answering: no record, no data.
import { createHash, randomUUID } from 'node:crypto';
import cds from '@sap/cds';

async function add(db: any, entry: Record<string, unknown>): Promise<void> {
  await db.run((cds as any).ql.INSERT.into('jod.audit.Events')
    .entries({ ID: randomUUID(), at: new Date().toISOString(), ...entry }));
}

// The same filter always gives the same text: object keys are sorted at every depth.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).filter((key) => object[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function recordQuery(db: any, user_id: string, subject: string, filter: string): Promise<void> {
  return add(db, { user_id, action: 'query', subject, filter: filter.slice(0, 2000) });
}

// A read through OData (AUD-37). What a person filtered on (document numbers, names, key values) must not be kept, so
// the row holds the entity, the scope (companies and version), and the names of the other options and of the filtered
// fields. No hash of the request either: a short value such as a document number can be found again from one.
// `url` is the request as received, still encoded: an `&` inside a value must not make a piece of it look like a name.
const SCOPE: Record<string, RegExp> = { companies: /^(all|[A-Za-z0-9]{1,4}(,[A-Za-z0-9]{1,4})*)$/, expected_version: /^\d{1,9}$/ };
const NAME = /^\$?[A-Za-z_]{1,30}$/;

export function recordRead(db: any, user_id: string, subject: string, url: string, fields: string[]): Promise<void> {
  const at = url.indexOf('?');
  const path = at < 0 ? url : url.slice(0, at);
  // Only the first name of the path: keys can follow it in brackets or as further segments.
  const entity = /^\/[A-Za-z_]*/.exec(path)?.[0] ?? '/';
  const rest = path.slice(entity.length);
  const shown = rest === '' || rest === '/$count' ? rest : '/…';
  const options = (at < 0 ? '' : url.slice(at + 1)).split('&').filter(Boolean).map((option) => {
    const text = decodeURIComponent(option);
    const [name, ...value] = text.split('=');
    if (!NAME.test(name)) return '?';
    return SCOPE[name]?.test(value.join('=')) ? text : name;
  });
  if (fields.length) options.push(`fields:${[...new Set(fields)].sort().join(',')}`);
  const filter = `${entity}${shown}${options.length ? `?${options.join('&')}` : ''}`.slice(0, 2000);
  return add(db, { user_id, action: 'query', subject, filter });
}

export function recordExport(
  db: any, user_id: string, subject: string, filter: Record<string, unknown>, row_count: number, version: number,
): Promise<void> {
  const filter_hash = createHash('sha256').update(canonical(filter)).digest('hex');
  return add(db, { user_id, action: 'export', subject, filter_hash, row_count, version });
}

// A change to who may use the app (step 7.1): who changed whom, and the before and after values. No result data.
export function recordAccessChange(db: any, actor: string, target: string, change: Record<string, unknown>): Promise<void> {
  // A cut-off record would be worse than none: a change too large to record is refused, and nothing changes.
  const filter = canonical({ user: target, ...change });
  if (filter.length > 2000) throw Object.assign(new Error('Too much to record in one change: grant fewer companies'), { status: 400 });
  return add(db, { user_id: actor, action: 'access', subject: target.slice(0, 255), filter });
}

// A change an admin makes (steps 7.2, 7.5): what was changed, and its value before and after. No result data.
// `subject` names the thing, for example a setting, or `snapshot:<measure>` for a rollback.
export function recordAdminChange(db: any, actor: string, subject: string, change: Record<string, unknown>): Promise<void> {
  const filter = canonical({ setting: subject, ...change });
  if (filter.length > 2000) throw Object.assign(new Error('Too much to record in one change'), { status: 400 });
  return add(db, { user_id: actor, action: 'config', subject: subject.slice(0, 255), filter });
}

export const recordSettingChange = recordAdminChange;
