// What a request of `explore` asks to see of a group's lines (docs/drill-down-pilot-contract.md, sections 4.1 and 5.1):
// the filters, the search, the sort, the page size and the marker of the page before. Nothing here says who may see the
// group or whether it is proven; the service has settled both before any of this is used.
import { createHash } from 'node:crypto';
import cds from '@sap/cds';
import { AGEING_SETTINGS } from '../load/run-now.ts';
import { ageingBandNames } from './measures/commitmentAgeing.ts';
import { refuse } from './scope.ts';

const SORTS = ['document_key', 'document_date', 'age_days', 'open'] as const;
type SortField = typeof SORTS[number];
const PAGE_SIZES = [25, 50, 100];
const DEFAULT_PAGE = 50;

export interface Selection {
  bucket?: string; purchasing_group?: string; supplier_code?: string;
  date_from?: string; date_to?: string; open_min?: string; open_max?: string; search?: string;
  field: SortField; direction: 'asc' | 'desc'; top: number; marker: string | null;
  used: string[]; // the names of the filters used, which is all the audit log holds of them
}

// The request's fixed words: no value a person typed is in a refusal.
export const badRequest = (): never => refuse(400, 'This request is not accepted') as never;
export const changed = (): never =>
  refuse(409, 'The data has changed since this view was loaded; refresh to continue', 'VersionChanged') as never;

const given = (value: unknown): boolean => value !== undefined && value !== null && value !== '';
const text = (value: unknown, pattern: RegExp): string | undefined => {
  if (!given(value)) return undefined;
  return typeof value === 'string' && pattern.test(value) ? value : badRequest();
};
const AMOUNT = /^-?\d{1,22}(\.\d{1,6})?$/;
const date = (value: unknown): string | undefined => {
  const day = text(value, /^\d{4}-\d{2}-\d{2}$/);
  if (day === undefined) return undefined;
  const read = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(read.getTime()) && read.toISOString().startsWith(day) ? day : badRequest();
};

export function selectionOf(data: any): Selection {
  const bands = ageingBandNames(AGEING_SETTINGS.bucket_upper_days);
  const bucket = text(data.bucket, /^.{1,8}$/);
  if (bucket !== undefined && !bands.includes(bucket)) badRequest();
  const date_from = date(data.date_from);
  const date_to = date(data.date_to);
  if ((date_from === undefined) !== (date_to === undefined)) badRequest();
  const sort = text(data.sort, /^(document_key|document_date|age_days|open)( (asc|desc))?$/) ?? 'document_key';
  const [field, direction = 'asc'] = sort.split(' ') as [SortField, ('asc' | 'desc')?];
  const top = data.top ?? DEFAULT_PAGE;
  if (!PAGE_SIZES.includes(top)) badRequest();
  const filters = {
    bucket, date_from, date_to,
    purchasing_group: text(data.purchasing_group, /^.{1,3}$/),
    supplier_code: text(data.supplier_code, /^.{1,10}$/),
    open_min: text(data.open_min, AMOUNT), open_max: text(data.open_max, AMOUNT),
    search: text(data.search, /^[A-Za-z0-9]{1,40}$/),
  };
  const marker = text(data.marker, /^[A-Za-z0-9_-]{1,1000}$/) ?? null;
  return { ...filters, field, direction, top, marker,
    used: Object.entries(filters).filter(([, value]) => value !== undefined).map(([name]) => name) };
}

interface Lines {
  rawKey: { load_id: string; source: string; MANDT: string };
  company_code: string;
  amountColumn: string;
}

// The query narrowed to the lines that match every filter and the search.
export function matching(query: any, selection: Selection, lines: Lines): any {
  const { SELECT } = (cds as any).ql;
  const { bucket, date_from, date_to, open_min, open_max, purchasing_group, supplier_code, search } = selection;
  const amount = { ref: [lines.amountColumn] };
  // The orders of this company in the lines' own load, source and client.
  const orders = (where: object) => SELECT.from('jod.raw.EKKO').columns('EBELN')
    .where({ ...lines.rawKey, BUKRS: lines.company_code, ...where });
  if (bucket) query.where({ bucket });
  if (date_from) query.where({ document_date: { '>=': date_from } }).where({ document_date: { '<=': date_to } });
  if (open_min) query.where([amount, '>=', { val: open_min }]);
  if (open_max) query.where([amount, '<=', { val: open_max }]);
  if (purchasing_group) query.where({ document_key: { in: orders({ EKGRP: purchasing_group }) } });
  if (supplier_code) query.where({ document_key: { in: orders({ LIFNR: supplier_code }) } });
  if (search) {
    const start = `${search}%`;
    query.where([{ xpr: [{ ref: ['document_key'] }, 'like', { val: start }, 'or',
      { ref: ['document_key'] }, 'in', orders({ LIFNR: { like: start } })] }]);
  }
  return query;
}

// The order of the rows: the chosen column, then order number and item, so that no two rows share a place.
function columnsOf(selection: Selection, amountColumn: string): [string, 'asc' | 'desc'][] {
  const major = selection.field === 'open' ? amountColumn : selection.field;
  const ties: [string, 'asc' | 'desc'][] = [['document_key', 'asc'], ['line_key', 'asc']];
  return [[major, selection.direction], ...ties.filter(([column]) => column !== major)];
}

// The rows after the given one, in that order: beyond its first column, or level with it and beyond in the next.
function past(columns: [string, 'asc' | 'desc'][], row: Record<string, unknown>): any[] {
  const [[column, direction], ...rest] = columns;
  const beyond = [{ ref: [column] }, direction === 'asc' ? '>' : '<', { val: row[column] }];
  if (!rest.length) return beyond;
  return [...beyond, 'or', { xpr: [{ ref: [column] }, '=', { val: row[column] }, 'and', { xpr: past(rest, row) }] }];
}

export function inOrder(query: any, selection: Selection, amountColumn: string, after: Record<string, unknown> | null): any {
  const columns = columnsOf(selection, amountColumn);
  if (after) query.where([{ xpr: past(columns, after) }]);
  return query.orderBy(...columns.map(([column, direction]) => `${column} ${direction}`));
}

// What a marker belongs to. Its versions are held apart, so that a new version alone is told from a changed view.
export interface View { versions: number[]; company_code: string; basis: string; currency: string; category: string; companies: string[] }

const fingerprint = (view: View, selection: Selection): string => createHash('sha256').update(JSON.stringify([
  [...view.companies].sort(), view.company_code, view.basis, view.currency, view.category,
  selection.bucket, selection.purchasing_group, selection.supplier_code, selection.date_from, selection.date_to,
  selection.open_min, selection.open_max, selection.search, selection.field, selection.direction, selection.top,
])).digest('hex');

export function markerAfter(view: View, selection: Selection, amountColumn: string, row: any): string {
  const major = selection.field === 'open' ? amountColumn : selection.field;
  const at = [selection.field === 'age_days' ? Number(row[major]) : String(row[major]).slice(0, 40), row.document_key, row.line_key];
  return Buffer.from(JSON.stringify({ k: 'explore', v: view.versions, f: fingerprint(view, selection), at })).toString('base64url');
}

const POSITION: Record<SortField, (value: unknown) => boolean> = {
  document_key: (value) => typeof value === 'string' && value.length <= 10,
  document_date: (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value),
  age_days: (value) => Number.isSafeInteger(value),
  open: (value) => typeof value === 'string' && AMOUNT.test(value),
};

// The row the page before ended on, as the columns of the order. A marker is not signed, because it grants nothing: its
// values only say where to go on within the lines this request may see anyway.
export function rowAfter(view: View, selection: Selection, amountColumn: string): Record<string, unknown> | null {
  if (!selection.marker) return null;
  let read: any;
  try {
    read = JSON.parse(Buffer.from(selection.marker, 'base64url').toString('utf8'));
  } catch {
    badRequest();
  }
  const { k, v, f, at } = read ?? {};
  if (k !== 'explore' || !Array.isArray(v) || v.length !== 2 || !v.every(Number.isInteger) || !Array.isArray(at)
    || at.length !== 3 || f !== fingerprint(view, selection)) badRequest();
  const [value, document_key, line_key] = at;
  if (!POSITION[selection.field](value) || typeof document_key !== 'string' || !/^.{1,10}$/.test(document_key)
    || typeof line_key !== 'string' || !/^.{1,5}$/.test(line_key)) badRequest();
  if (v[0] !== view.versions[0] || v[1] !== view.versions[1]) changed();
  const major = selection.field === 'open' ? amountColumn : selection.field;
  return { [major]: value, document_key, line_key };
}
