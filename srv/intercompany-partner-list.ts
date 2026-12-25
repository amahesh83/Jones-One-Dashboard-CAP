// The rules for the group partner list: supplier and customer numbers that are group companies, or are not, where SAP
// gives no sign or a misleading one. What a file of it may hold, replacing the list, and the version a report names.
// The numbers live in the table and never in the program or in Git.
import cds from '@sap/cds';
import { listVersionOf, replaceWhole } from './intercompany-list-store.ts';
import { sapNumber } from './measures/intercompany-partners.ts';
import { refuse } from './scope.ts';

const HEADER = 'side,number,company,state';
const SIDES = new Set(['SUPPLIER', 'CUSTOMER']);
const STATES = new Set(['PROPOSED', 'CONFIRMED', 'OUTSIDE']);
const MOST_ROWS = 5000;
const TABLE = 'jod.settings.IntercompanyPartnerList';

export interface PartnerListEntry {
  side: 'SUPPLIER' | 'CUSTOMER';
  number: string;
  company: string; // '' when the company is not known
  state: 'PROPOSED' | 'CONFIRMED' | 'OUTSIDE';
  evidence: string; // why the entry is there, in the words of who wrote it
}

const keyOf = (row: { side: string; number: string }): string => `${row.side}|${row.number}`;
// What changes a report. The note does not, so it is not part of the version.
const calculated = (row: PartnerListEntry): string => [row.side, row.number, row.company, row.state].join(',');
const content = (row: PartnerListEntry): string => `${calculated(row)},${row.evidence}`;

export const partnerListVersion = (rows: PartnerListEntry[]): string => listVersionOf(rows, keyOf, calculated);

// Every line must be right, or nothing changes. The message names the line, never what it holds.
export function parsePartnerList(csv: string): PartnerListEntry[] {
  const bad = (line: number, what: string): never => refuse(400, `Line ${line}: ${what}`, 'PartnerListRefused');
  const lines = String(csv ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const cells = (text: string) => text.split(',').map((cell) => cell.trim());
  const head = lines.length ? cells(lines[0]).join(',').toLowerCase() : '';
  if (head !== HEADER && head !== `${HEADER},evidence`) bad(1, `the first line must be ${HEADER}, with or without evidence`);
  const noted = head !== HEADER;
  if (lines.length === 1) bad(2, 'the file holds no number');
  if (lines.length - 1 > MOST_ROWS) bad(MOST_ROWS + 2, `the list may hold ${MOST_ROWS} numbers`);
  const seen = new Set<string>();
  return lines.slice(1).map((text, index) => {
    const line = index + 2;
    const found = cells(text);
    // The note is the last column and may hold commas of its own.
    if (noted ? found.length < 5 : found.length !== 4) bad(line, `${noted ? 5 : 4} values are needed`);
    const [side, number, company, state] = found.map((cell, at) => (at < 4 ? cell.toUpperCase() : cell));
    const evidence = text.split(',').slice(4).join(',').trim().replace(/^"(.*)"$/, '$1').replaceAll('""', '"');
    if (!SIDES.has(side)) bad(line, 'the side must be SUPPLIER or CUSTOMER');
    if (!/^[0-9A-Z]{1,10}$/.test(number)) bad(line, 'the number is not right');
    if (!/^[0-9A-Z]{0,4}$/.test(company)) bad(line, 'the company code is not right');
    if (!STATES.has(state)) bad(line, 'the state must be PROPOSED, CONFIRMED or OUTSIDE');
    if (state === 'OUTSIDE' && company) bad(line, 'a number that is no group company takes no company');
    if (evidence.length > 255) bad(line, 'the evidence is longer than 255 characters');
    const row = { side, number: sapNumber(number), company, state, evidence } as PartnerListEntry;
    if (seen.has(keyOf(row))) bad(line, 'this number is listed twice on this side');
    seen.add(keyOf(row));
    return row;
  });
}

export async function partnerList(db: any): Promise<(PartnerListEntry & { changed_by: string; changed_at: string })[]> {
  const rows = await db.run((cds as any).ql.SELECT.from(TABLE));
  return rows.map((row: any) => ({ ...row, company: row.company ?? '', evidence: row.evidence ?? '' }))
    .sort((left: any, right: any) => (keyOf(left) < keyOf(right) ? -1 : keyOf(left) > keyOf(right) ? 1 : 0));
}

export async function replacePartnerList(db: any, actor: string, csv: string) {
  return replaceWhole(db, actor, {
    table: TABLE, audit: 'intercompany-partner-list', counted: 'numbers', next: parsePartnerList(csv),
    before: await partnerList(db), keyOf, content, version: partnerListVersion,
  });
}
