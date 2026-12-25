// The read-only rules catalogue (issue #430): a typed allow-list of every approved business-rule ID and what the
// screen may say about it. A row that does not fit the list exactly stops the service at start. Nothing here
// writes: the only editable rules are the existing settings whose consumer is verified, changed by SettingsService.
import { settingDef } from '../admin-settings-registry.ts';
import { CATALOGUE_DATA } from './catalogue-data.ts';

export type ConsumerStatus = 'verified' | 'no_active_consumer' | 'not_implemented' | 'gated';
type State = { class: string; consumer_status: ConsumerStatus; editable: boolean };

// The dispositions of the approved register. Any other text is refused.
const state = (className: string, consumer_status: ConsumerStatus, editable = false): State =>
  ({ class: className, consumer_status, editable });
const STATES = new Map<string, State>([
  ['existing setting - consumer verified; keep editable under C2V contract', state('E', 'verified', true)],
  ['existing setting - NO ACTIVE RUNTIME CONSUMER; quarantine read-only', state('E', 'no_active_consumer')],
  ['retained invariant - implemented; preserve and regression-guard', state('L', 'verified')],
  ['personal setting - implemented; preserve', state('U', 'verified')],
  ['candidate admin choice - not implemented; blocked until approved/adapter/tests', state('C', 'not_implemented')],
  ['gated definition/dependency - blocked; edit control must stay hidden', state('G', 'gated')],
]);
const STEWARDS = ['Finance', 'Group Finance', 'Operations', 'Privacy', 'Procurement', 'Projects'];

// When a change to an existing setting takes effect (plan v2, section 4.3).
const UNUSED = 'No effect: this setting is not currently applied to reports.';
const TIMING = new Map<string, string>([
  ['people.show_creator', 'Off hides creator IDs at the next People read. On shows them only after a new People build and publication.'],
  ['diagnostics.record_detail_roles', 'From the next diagnostics request.'],
  ['diagnostics.retention_days', 'At the next clean-up sweep.'],
  ['snapshots.rollback_steps', 'At the next snapshot overview.'],
  ['committed.categories', UNUSED],
  ['committed.included_states', UNUSED],
  ['timing.overdue_tolerance_days', UNUSED],
  ['currency.eur_rate_type', 'From the next EUR request.'],
  ['intercompany.migration_document_types', 'At the next build of the Intercompany report.'],
]);

// Each text field of a row and the longest it may be; the lengths match the service's types.
const FIELDS = {
  id: 60, class: 1, area: 60, group: 60, steward: 40, label: 120, disposition: 120, status: 200, summary: 200,
  consumers: 600, files: 400, symbols: 300,
} as const;
export type Row = Record<keyof typeof FIELDS, string>;
export type Definition = Row & { consumer_status: ConsumerStatus; editable: boolean; effective_timing: string | null };

export function parseDefinitions(rows: readonly unknown[]): Definition[] {
  const seen = new Set<string>();
  return rows.map((raw, index) => {
    const bad = (why: string): never => { throw new Error(`Rules catalogue row ${index + 1}: ${why}`); };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('not an object');
    const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(FIELDS, key));
    if (unknown.length) return bad(`unknown field ${unknown.join(', ')}`);
    for (const [key, longest] of Object.entries(FIELDS)) {
      const value = (raw as Record<string, unknown>)[key];
      if (!Object.hasOwn(raw, key) || typeof value !== 'string' || !value || value.length > longest) {
        return bad(`${key} must be text of 1 to ${longest} characters`);
      }
    }
    const row = raw as Row;
    if (!/^[a-z]+(_[a-z]+)*(\.[a-z]+(_[a-z]+)*)+$/.test(row.id)) return bad('malformed id');
    if (seen.has(row.id)) return bad(`${row.id} is listed twice`);
    seen.add(row.id);
    const known = STATES.get(row.disposition);
    if (!known) return bad('unknown disposition');
    if (row.class !== known.class) return bad(`class ${row.class} does not fit its disposition`);
    if (!STEWARDS.includes(row.steward)) return bad('unknown steward');
    // An existing setting is exactly one that the registry holds.
    if ((row.class === 'E') !== Boolean(settingDef(row.id))) return bad(`${row.id} and the settings registry disagree`);
    return {
      ...row, consumer_status: known.consumer_status, editable: known.editable,
      effective_timing: row.class === 'E' ? TIMING.get(row.id) ?? bad('no effective timing') : null,
    };
  });
}

export const DEFINITIONS: readonly Definition[] = parseDefinitions(CATALOGUE_DATA);
