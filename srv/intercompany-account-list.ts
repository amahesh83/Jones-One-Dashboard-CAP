// The rules for the intercompany account list: what a file of it may hold, replacing the list, and the version a
// report names. A change and its audit row are written in the caller's transaction, so they stand or fall together.
import { createHash } from 'node:crypto';
import cds from '@sap/cds';
import { recordAdminChange } from './audit.ts';
import { refuse } from './scope.ts';

const HEADER = ['chart', 'account', 'nature', 'direction', 'state'];
const NATURES = new Set(['GOODS_SERVICES', 'DIVIDEND', 'LOAN', 'OTHER', 'CLEARING']);
const DIRECTED = new Set(['DIVIDEND', 'LOAN']);
const DIRECTIONS = new Set(['PAYABLE', 'RECEIVABLE']);
const STATES = new Set(['PROPOSED', 'CONFIRMED']);
const MOST_ROWS = 5000;
const TABLE = 'jod.settings.IntercompanyAccountList';

export interface ListEntry {
  chart: string;
  account: string;
  nature: 'GOODS_SERVICES' | 'DIVIDEND' | 'LOAN' | 'OTHER' | 'CLEARING';
  direction: '' | 'PAYABLE' | 'RECEIVABLE';
  state: 'PROPOSED' | 'CONFIRMED';
}

const keyOf = (row: { chart: string; account: string }): string => `${row.chart}|${row.account}`;
const byKey = (left: ListEntry, right: ListEntry): number => (keyOf(left) < keyOf(right) ? -1 : keyOf(left) > keyOf(right) ? 1 : 0);
const content = (row: ListEntry): string => [row.chart, row.account, row.nature, row.direction, row.state].join(',');

/** The same entries always give the same version, whatever their order; an empty list has none. */
export function listVersion(rows: ListEntry[]): string {
  if (!rows.length) return '';
  return createHash('sha256').update([...rows].sort(byKey).map(content).join('\n')).digest('hex').slice(0, 16);
}

// Every line must be right, or nothing changes. The message names the line, never what it holds.
export function parseList(csv: string): ListEntry[] {
  const bad = (line: number, what: string): never => refuse(400, `Line ${line}: ${what}`, 'AccountListRefused');
  const lines = String(csv ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const cells = (text: string) => text.split(',').map((cell) => cell.trim());
  if (!lines.length || cells(lines[0]).join(',').toLowerCase() !== HEADER.join(',')) {
    bad(1, `the first line must be ${HEADER.join(',')}`);
  }
  if (lines.length === 1) bad(2, 'the file holds no account');
  if (lines.length - 1 > MOST_ROWS) bad(MOST_ROWS + 2, `the list may hold ${MOST_ROWS} accounts`);
  const seen = new Set<string>();
  return lines.slice(1).map((text, index) => {
    const line = index + 2;
    const found = cells(text);
    if (found.length !== HEADER.length) bad(line, `${HEADER.length} values are needed`);
    const [chart, number, nature, direction, state] = found.map((cell, at) => (at < 2 ? cell : cell.toUpperCase()));
    if (!/^[0-9A-Z]{1,4}$/.test(chart)) bad(line, 'the chart of accounts is not right');
    if (!/^[0-9A-Z]{1,10}$/.test(number)) bad(line, 'the account number is not right');
    if (!NATURES.has(nature)) bad(line, `the nature must be one of ${[...NATURES].join(', ')}`);
    if (DIRECTED.has(nature) ? !DIRECTIONS.has(direction) : direction !== '') {
      bad(line, 'a dividend or a loan needs PAYABLE or RECEIVABLE; other natures take no direction');
    }
    if (!STATES.has(state)) bad(line, 'the state must be PROPOSED or CONFIRMED');
    // As SAP holds it: a number is filled with leading zeros to ten places.
    const account = /^\d+$/.test(number) ? number.padStart(10, '0') : number;
    const row = { chart, account, nature, direction, state } as ListEntry;
    if (seen.has(keyOf(row))) bad(line, 'this account of this chart is listed twice');
    seen.add(keyOf(row));
    return row;
  });
}

export async function accountList(db: any): Promise<(ListEntry & { changed_by: string; changed_at: string })[]> {
  const rows = await db.run((cds as any).ql.SELECT.from(TABLE));
  return rows.map((row: any) => ({ ...row, direction: row.direction ?? '' })).sort(byKey);
}

/** Replaces the whole list. An entry that did not change keeps who last changed it and when. */
export async function replaceList(db: any, actor: string, csv: string) {
  const next = parseList(csv);
  const { INSERT, DELETE } = (cds as any).ql;
  const before = await accountList(db);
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
  const version = listVersion(next);
  if (!added && !changed && !removed) return { added, changed, removed, version };
  await db.run(DELETE.from(TABLE));
  await db.run(INSERT.into(TABLE).entries(entries));
  await recordAdminChange(db, actor, 'intercompany-account-list', {
    before: { accounts: before.length, version: listVersion(before) },
    after: { accounts: next.length, version, added, changed, removed },
  });
  return { added, changed, removed, version };
}
