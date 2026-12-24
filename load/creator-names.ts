// The names behind the creator IDs People lists. Only the user ID and the display name are read, only for the creators of
// this load, only from the load's own SAP client. A build lists creators only while creator display is on, so nothing is
// read otherwise. Names are stored beside CORE, never in RAW; logs get counts only.
import cds from '@sap/cds';
import { relationFor } from './loader.ts';
import { selectRows } from './sql.ts';

const CHUNK = 200;

export interface NameCounts { asked: number; found: number }

export async function loadCreatorNames(
  db: any, load_id: string, source: { relations?: Record<string, string>; schema?: string } = {},
): Promise<NameCounts> {
  const { SELECT, INSERT } = (cds as any).ql;
  const listed: any[] = await db.run(SELECT.from('jod.core.PeopleCreatorGroups').columns('creator_id')
    .where({ load_id }).groupBy('creator_id'));
  const ids = listed.map((row) => String(row.creator_id));
  if (!ids.length) return { asked: 0, found: 0 };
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
