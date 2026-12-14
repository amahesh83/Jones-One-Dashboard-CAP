// The settings an admin may change (plan step 7.2), each with its default and its own check. A setting that is not
// listed here cannot be stored. New settings are added here, one at a time, together with the measure that reads them.
//
// Each default is the value the measure uses today, so a deployment that never changes a setting behaves as before.
// A check accepts exactly what the measure accepts: a stored value the measure would refuse must never get in.
import { readFileSync } from 'node:fs';

export interface SettingDef {
  name: string;
  group: string;
  label: string; // plain English, for the settings screen
  help: string;
  default: unknown;
  // Returns the value in its one canonical form, or throws a message that says what is wrong.
  check(value: unknown): unknown;
}

const timing = JSON.parse(readFileSync(new URL('../config/timing-settings.json', import.meta.url), 'utf8'));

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

export const REGISTRY: SettingDef[] = [
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing', label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    default: timing.overdue_tolerance_days,
    check: (value) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 30
      ? value : bad('The tolerance must be a whole number of days from 0 to 30')),
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added. Contracts and quotations are never committed.',
    default: ['PO'],
    check: oneOf(['PO', 'SCHEDULING_AGREEMENT'], 'Committed categories'),
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    default: ['ACTIVE'],
    check: oneOf(['ACTIVE', 'BLOCKED', 'UNRELEASED'], 'Committed states', 'ACTIVE'),
  },
];

export const settingDef = (name: unknown): SettingDef | undefined => REGISTRY.find((def) => def.name === name);
