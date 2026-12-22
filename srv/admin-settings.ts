// The rules for the admin settings (plan step 7.2). A change and its audit row are written in the caller's
// transaction, so they stand or fall together. Measures read a setting with `settingValue`.
import cds from '@sap/cds';
import { recordSettingChange } from './audit.ts';
import { REGISTRY, settingDef } from './admin-settings-registry.ts';
import { refuse } from './scope.ts';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// A change to a setting nothing reads would look as if it had taken effect, so it is refused here, for every caller.
const refuseUnused = (): never => refuse(409, 'This setting is not currently applied to reports.', 'SettingNotEditable');

async function stored(db: any, name: string): Promise<any | undefined> {
  const [row] = await db.run((cds as any).ql.SELECT.from('jod.settings.Values').where({ name }));
  return row;
}

// The value a measure should use now: the admin's, or the default when none was set. A stored value is checked
// again on the way out, so a check made stricter later can never let an older value reach a measure: it fails instead.
export async function settingValue(db: any, name: string): Promise<unknown> {
  const def = settingDef(name);
  if (!def) throw new Error(`Unknown setting ${name}`);
  const row = await stored(db, name);
  return row ? def.check(JSON.parse(row.value)) : def.default;
}

export interface SettingView {
  name: string; group: string; label: string; help: string;
  value: string; default_value: string; // JSON text, so one column holds a number or a list
  is_default: boolean; changed_by: string | null; changed_at: string | null;
  editable: boolean; consumer_status: 'verified' | 'no_active_consumer';
}

export async function listSettings(db: any): Promise<SettingView[]> {
  const rows: any[] = await db.run((cds as any).ql.SELECT.from('jod.settings.Values'));
  const byName = new Map(rows.map((row) => [row.name, row]));
  return REGISTRY.map((def) => {
    const row = byName.get(def.name);
    return {
      name: def.name, group: def.group, label: def.label, help: def.help,
      value: row ? row.value : JSON.stringify(def.default), default_value: JSON.stringify(def.default),
      is_default: !row, changed_by: row?.changed_by ?? null, changed_at: row?.changed_at ?? null,
      editable: !def.noConsumer, consumer_status: def.noConsumer ? 'no_active_consumer' : 'verified',
    };
  });
}

export async function setSetting(db: any, actor: string, name: unknown, valueText: unknown): Promise<void> {
  const { UPSERT } = (cds as any).ql;
  const def = settingDef(name);
  if (!def) return refuse(404, 'No such setting');
  if (def.noConsumer) return refuseUnused();
  if (typeof valueText !== 'string' || valueText.length > 800) return refuse(400, 'The value must be JSON text of up to 800 characters');
  let parsed: unknown;
  try { parsed = JSON.parse(valueText); } catch { return refuse(400, 'The value is not valid JSON'); }
  let value: unknown;
  try { value = def.check(parsed); } catch (error) { return refuse(400, (error as Error).message); }
  const before = await settingValue(db, def.name);
  if (same(before, value)) return; // nothing changes, so nothing is recorded
  // Setting a value equal to the default is stored too: a later change of the default must not move it silently.
  await db.run(UPSERT.into('jod.settings.Values').entries({
    name: def.name, value: JSON.stringify(value), changed_by: actor, changed_at: new Date().toISOString(),
  }));
  await recordSettingChange(db, actor, def.name, { before, after: value });
}

// Back to the default.
export async function resetSetting(db: any, actor: string, name: unknown): Promise<void> {
  const def = settingDef(name);
  if (!def) return refuse(404, 'No such setting');
  if (def.noConsumer) return refuseUnused();
  const row = await stored(db, def.name);
  if (!row) return;
  await db.run((cds as any).ql.DELETE.from('jod.settings.Values').where({ name: def.name }));
  await recordSettingChange(db, actor, def.name, { before: JSON.parse(row.value), after: def.default, reset: true });
}
