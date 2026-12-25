// The names and e-mail addresses behind the creator IDs People lists. Only the user ID, the display name and one e-mail
// address are kept, only for the creators of this load, only from the load's own SAP client. A build lists creators only
// while creator display is on, so nothing is read otherwise. Both are stored beside CORE, never in RAW; logs get counts only.
import cds from '@sap/cds';
import { relationFor } from './loader.ts';
import { selectRows } from './sql.ts';

const CHUNK = 200;
type Source = { relations?: Record<string, string>; schema?: string };

export interface NameCounts { asked: number; found: number }

export async function loadCreatorNames(db: any, load_id: string, source: Source = {}): Promise<NameCounts> {
  const { SELECT, INSERT } = (cds as any).ql;
  const listed: any[] = await db.run(SELECT.from('jod.core.PeopleCreatorGroups').columns('creator_id')
    .where({ load_id }).groupBy('creator_id'));
  const ids = listed.map((row) => String(row.creator_id));
  if (!ids.length) return { asked: 0, found: 0 };
  await loadCreatorEmails(db, load_id, ids, source);
  const log = (cds as any).log('people-names');
  try {
    const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const relation = relationFor('V_USR_NAME', source.relations, source.schema);
    const names = new Map<string, string>();
    for (let at = 0; at < ids.length; at += CHUNK) {
      const part = ids.slice(at, at + CHUNK);
      const rows = await selectRows(db,
        `SELECT BNAME AS id, NAME_TEXT AS label FROM ${relation} WHERE MANDT = ? AND BNAME IN (${part.map(() => '?').join(',')}) ORDER BY BNAME, NAME_TEXT`,
        ['id', 'label'], [load.client, ...part]);
      // The view can hold more than one row for a user: the first name in order is taken.
      for (const row of rows) {
        const name = String(row.label ?? '').trim().slice(0, 80);
        if (name && !names.has(String(row.id))) names.set(String(row.id), name);
      }
    }
    if (names.size) {
      await db.run(INSERT.into('jod.core.PeopleCreatorNames')
        .entries([...names].map(([creator_id, creator_name]) => ({ load_id, creator_id, creator_name }))));
    }
    log.info(`creator names: asked ${ids.length}, found ${names.size}`);
    return { asked: ids.length, found: names.size };
  } catch (error) {
    // People stands without names: creators stay listed by ID. The message is kept for its reason (a missing SAP
    // authorisation names it), with any creator ID taken out.
    let reason = String((error as Error)?.message ?? error);
    for (const id of ids) reason = reason.split(id).join('…');
    log.warn(`creator names not read (asked ${ids.length}): ${reason.slice(0, 300)}`);
    return { asked: ids.length, found: 0 };
  }
}

const marks = (values: unknown[]): string => values.map(() => '?').join(',');
const text = (value: unknown): string => String(value ?? '').trim();

/**
 * One address per creator: the user record (USR21) names the person and address numbers, and ADR6 holds their addresses.
 * The address marked as standard wins, then the lowest sequence number. A source user without the right to read either
 * table only costs the addresses: nothing else waits for them.
 */
export async function loadCreatorEmails(db: any, load_id: string, ids: string[], source: Source = {}): Promise<NameCounts> {
  const { SELECT, INSERT } = (cds as any).ql;
  const log = (cds as any).log('people-emails');
  const secret = [...ids];
  try {
    const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const users = relationFor('USR21', source.relations, source.schema);
    const addresses = relationFor('ADR6', source.relations, source.schema);
    const emails = new Map<string, string>();
    for (let at = 0; at < ids.length; at += CHUNK) {
      const part = ids.slice(at, at + CHUNK);
      const persons = await selectRows(db,
        `SELECT BNAME AS id, PERSNUMBER AS person, ADDRNUMBER AS address FROM ${users} WHERE MANDT = ? AND BNAME IN (${marks(part)})`,
        ['id', 'person', 'address'], [load.client, ...part]);
      const numbers = [...new Set(persons.map((row) => text(row.person)).filter(Boolean))];
      if (!numbers.length) continue;
      secret.push(...numbers);
      // ADR6 names its client column CLIENT.
      const rows = await selectRows(db,
        `SELECT PERSNUMBER AS person, ADDRNUMBER AS address, SMTP_ADDR AS email, FLGDEFAULT AS standard, CONSNUMBER AS seq ` +
        `FROM ${addresses} WHERE CLIENT = ? AND PERSNUMBER IN (${marks(numbers)})`,
        ['person', 'address', 'email', 'standard', 'seq'], [load.client, ...numbers]);
      const rank = (row: Record<string, unknown>) => `${text(row.standard) === 'X' ? 0 : 1}${text(row.seq).padStart(3, '0')}`;
      const best = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        if (!text(row.email)) continue;
        const key = `${text(row.person)}/${text(row.address)}`;
        const held = best.get(key);
        if (!held || rank(row) < rank(held)) best.set(key, row);
      }
      for (const person of persons) {
        const found = best.get(`${text(person.person)}/${text(person.address)}`);
        if (found) emails.set(String(person.id), text(found.email).slice(0, 241));
      }
    }
    if (emails.size) {
      await db.run(INSERT.into('jod.core.PeopleCreatorEmails')
        .entries([...emails].map(([creator_id, email]) => ({ load_id, creator_id, email }))));
    }
    log.info(`creator e-mail addresses: asked ${ids.length}, found ${emails.size}`);
    return { asked: ids.length, found: emails.size };
  } catch (error) {
    let reason = String((error as Error)?.message ?? error);
    for (const value of secret) reason = reason.split(value).join('…');
    log.warn(`creator e-mail addresses not read (asked ${ids.length}): ${reason.slice(0, 300)}`);
    return { asked: ids.length, found: 0 };
  }
}
