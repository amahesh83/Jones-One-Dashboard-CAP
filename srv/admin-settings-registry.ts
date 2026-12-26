// The settings an admin may change (plan step 7.2), each with its default and its own check. A setting that is not
// listed here cannot be stored. New settings are added here, one at a time, together with the measure that reads them.
//
// Each default is the value the measure uses today, so a deployment that never changes a setting behaves as before.
// A check accepts exactly what the measure accepts: a stored value the measure would refuse must never get in.
import { ROLES } from './access.ts';
import { RATE_TYPES } from './group-currency.ts';
import { MIGRATION_DOCUMENT_TYPES } from './migration-types.ts';
export interface SettingDef {
  name: string;
  group: string;
  label: string; // plain English, for the settings screen
  help: string;
  default: unknown;
  // Nothing that runs reads it (E-1, E-2): it is listed with what is stored, and cannot be set or reset.
  noConsumer?: true;
  // Returns the value in its one canonical form, or throws a message that says what is wrong.
  check(value: unknown): unknown;
}

const bad = (message: string): never => { throw new Error(message); };

// A list of distinct words from a fixed set, kept in the set's order so equal choices are stored equally.
function oneOf(allowed: string[], what: string, must?: string) {
  return (value: unknown): string[] => {
    if (!Array.isArray(value) || !value.length || !value.every((item) => typeof item === 'string')) {
      return bad(`${what} must be a non-empty list of words`);
    }
    if (new Set(value).size !== value.length) return bad(`${what} lists a value twice`);
    const unknown = value.filter((item) => !allowed.includes(item));
    if (unknown.length) return bad(`${what}: ${unknown.join(', ')} is not allowed (choose from ${allowed.join(', ')})`);
    if (must && !value.includes(must)) return bad(`${what} must include ${must}`);
    return allowed.filter((item) => value.includes(item));
  };
}

// SAP document types: two letters or digits each, none twice; written in capitals and kept sorted, so that equal lists
// are stored equally. The list may be empty.
function documentTypes(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && /^[A-Za-z0-9]{2}$/.test(item))) {
    return bad('Each document type must be two letters or digits');
  }
  const types = value.map((item: string) => item.toUpperCase());
  if (new Set(types).size !== types.length) return bad('A document type is listed twice');
  return types.sort();
}

export const REGISTRY: SettingDef[] = [
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing', label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    default: 3, // `config/timing-settings.json`; a test keeps the two equal (that file is not part of the deployed service)
    noConsumer: true,
    check: (value) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 30
      ? value : bad('The tolerance must be a whole number of days from 0 to 30')),
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added. Contracts and quotations are never committed.',
    default: ['PO'],
    noConsumer: true,
    check: oneOf(['PO', 'SCHEDULING_AGREEMENT'], 'Committed categories'),
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    default: ['ACTIVE'],
    noConsumer: true,
    check: oneOf(['ACTIVE', 'BLOCKED', 'UNRELEASED'], 'Committed states', 'ACTIVE'),
  },
  {
    // D5 (§12): who may see record-level run problems (PO/document numbers) and download the run log; enforced
    // in F8, settings only here. Values are the app roles of srv/access.ts (ROLES): the super admins are included
    // through `admin`, because a super admin must hold the admin role (access.ts isSuperAdmin).
    name: 'diagnostics.record_detail_roles', group: 'Diagnostics', label: 'Roles that may see record-level run problems and download the run log',
    help: 'App roles (viewer, analyst, technical, admin) allowed to see document-level run problems and download the run log. The admin role includes the super admins, who must also hold the admin role.',
    default: ['technical', 'admin'],
    check: oneOf(ROLES, 'Record-detail roles'),
  },
  {
    // D6 (§12): how long run problems and run logs are kept; read by the retention clean-up in F8.
    name: 'diagnostics.retention_days', group: 'Diagnostics', label: 'Days to keep run problems and run logs',
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    default: 30,
    check: (value) => (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 365
      ? value : bad('The retention must be a whole number of days from 1 to 365')),
  },
  {
    name: 'snapshots.rollback_steps', group: 'Snapshots', label: 'How many earlier versions an admin can go back to',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. 1 to 5. Versions are never deleted.',
    default: 2,
    check: (value) => (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5
      ? value : bad('The number of versions must be a whole number from 1 to 5')),
  },
  {
    name: 'people.show_creator', group: 'People', label: 'Show creator IDs in the People report',
    help: 'When off, creator IDs are hidden from the People service and published report; classification counts stay available. When on, each People group shows its creator ID. Personal-data privacy approval remains an owner step.',
    default: false,
    check: (value) => (typeof value === 'boolean' ? value : bad('The creator display setting must be true or false')),
  },
  {
    // Decision 37. Read on every EUR request (srv/eur-read.ts).
    name: 'currency.eur_rate_type', group: 'Currency', label: 'Rate type for group currency EUR',
    help: 'Applies to all reports at once. No new import is needed. Figures in document and company currency do not change.',
    default: 'EURX',
    check: (value) => ((RATE_TYPES as readonly unknown[]).includes(value)
      ? value : bad(`The rate type must be one of ${RATE_TYPES.join(', ')}`)),
  },
  {
    // Intercompany specification 5.6. Read when the report is built (srv/intercompany-build.ts); Payables Ageing keeps
    // its own fixed list.
    name: 'intercompany.migration_document_types', group: 'Intercompany', label: 'Document types of migration entries',
    help: 'Entries of these SAP document types are shown apart in Intercompany and are not counted as trade. Each is two letters or digits; the list may be empty. Applies from the next load.',
    default: [...MIGRATION_DOCUMENT_TYPES],
    check: documentTypes,
  },
];

export const settingDef = (name: unknown): SettingDef | undefined => REGISTRY.find((def) => def.name === name);
