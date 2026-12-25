// The rules for the intercompany account list: what a file of it may hold, replacing the list, and the version a
// report names. A change and its audit row are written in the caller's transaction, so they stand or fall together.
import cds from '@sap/cds';
import { listVersionOf, replaceWhole } from './intercompany-list-store.ts';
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

export const listVersion = (rows: ListEntry[]): string => listVersionOf(rows, keyOf, content);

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

export async function replaceList(db: any, actor: string, csv: string) {
  return replaceWhole(db, actor, {
    table: TABLE, audit: 'intercompany-account-list', counted: 'accounts', next: parseList(csv),
    before: await accountList(db), keyOf, content, version: listVersion,
  });
}
