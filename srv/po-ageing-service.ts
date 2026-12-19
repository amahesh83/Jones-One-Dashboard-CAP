// Read-only PO ageing drill-down: the matching published commitment-ageing lines for one
// validated group key. Every call rechecks company scope, pins the live snapshot version,
// returns only the existing published MART lines (no SAP, no RAW, no new table, no write)
// and records one query audit row.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { chosenCompanies, namesAllowed, refuse } from './scope.ts';
import { checkVersion, liveVersion } from './summary.ts';

const MEASURE = 'commitment-ageing';
// config/commitment-ageing.json row_cap; test/po-ageing-key.test.js keeps the two equal.
export const LINE_ROW_CAP = 5000;
export const DEFAULT_LINE_PAGE_SIZE = 50;
export const MAX_LINE_PAGE_SIZE = 100;
const NOT_FOUND = 'Ageing group not found';

// Keep in step with app/dashboard/po-ageing-key.js: the packaged srv bundle
// cannot import from app/dashboard, so the server validates the same group key
// (allow-listed fields, canonical base64url, ASCII JSON only) independently.
const GROUP_KEY_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const GROUP_FIELDS = ['measure', 'company_code', 'basis', 'currency', 'category', 'bucket', 'version'];
const COMPANY_PATTERN = /^[A-Za-z0-9]{1,4}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const CATEGORY_PATTERN = /^[A-Za-z0-9_]{1,24}$/;
const BUCKET_PATTERN = /^(?:[A-Za-z0-9]{1,8}|\d{1,4}-\d{1,4}|\d{1,4}\+)$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

interface AgeingGroup {
  measure: string;
  company_code: string;
  basis: string;
  currency: string;
  category: string;
  bucket: string;
  version: number;
}

function decodeAsciiBase64Url(text: string): string | null {
  if (!GROUP_KEY_PATTERN.test(text) || text.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i += 1) {
    const value = ALPHABET.indexOf(text[i]);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) return null;
  let out = '';
  for (const byte of bytes) {
    if (byte > 0x7f) return null;
    out += String.fromCharCode(byte);
  }
  return out;
}

function validateGroupKey(value: unknown): AgeingGroup | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== GROUP_FIELDS.length) return null;
  for (const field of GROUP_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) return null;
  }
  const { measure, company_code, basis, currency, category, bucket, version } = record;
  if (measure !== MEASURE) return null;
  if (typeof company_code !== 'string' || !COMPANY_PATTERN.test(company_code)) return null;
  if (basis !== 'DOCUMENT' && basis !== 'LOCAL') return null;
  if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) return null;
  if (typeof category !== 'string' || !CATEGORY_PATTERN.test(category)) return null;
  if (typeof bucket !== 'string' || !BUCKET_PATTERN.test(bucket)) return null;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null;
  return { measure, company_code, basis, currency, category, bucket, version };
}

function decodeGroupKey(input: unknown): AgeingGroup | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > 512 || !GROUP_KEY_PATTERN.test(input)) return null;
  const json = decodeAsciiBase64Url(input);
  if (json === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return validateGroupKey(parsed);
}

// Unknown, malformed, foreign and stale-key groups share one answer: no hint of a record.
const notFound = (): never => refuse(404, NOT_FOUND, 'NotFound');

const dateText = (value: unknown): string => (value instanceof Date
  ? value.toISOString().slice(0, 10)
  : String(value ?? '').slice(0, 10));
const textOf = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const integerOf = (value: unknown): number => Number(value);
const booleanOf = (value: unknown): boolean => value === true || value === 1 || value === '1' || value === 'true';

function pageInteger(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

function boundedSkip(value: unknown): number {
  const requested = pageInteger(value, 0);
  return requested < 0 ? 0 : Math.min(requested, LINE_ROW_CAP);
}

function boundedTop(value: unknown): number {
  const requested = pageInteger(value, DEFAULT_LINE_PAGE_SIZE);
  if (requested < 1) return DEFAULT_LINE_PAGE_SIZE;
  return Math.min(requested, MAX_LINE_PAGE_SIZE);
}

async function detail(db: any, req: any) {
  const { SELECT } = (cds as any).ql;
  const user = req.user;
  const data = req.data ?? {};

  // Refused reads fail before any scoped read and write no query audit row: nothing was read or disclosed.
  const companies = await chosenCompanies(db, user.id, data.companies);
  const group = decodeGroupKey(data.group);
  if (!group) return notFound();
  // A copied link may name another company: only the companies this caller resolved may match.
  if (!companies.includes(group.company_code)) return notFound();

  const live = await liveVersion(db, companies, MEASURE);
  checkVersion(live, data.expected_version);
  if (group.version !== live.version) return notFound();
  if (!live.published.includes(group.company_code)) return notFound();

  const named = namesAllowed(user);
  const groupColumns = ['version', 'company_code', 'basis', 'currency', 'category', 'bucket', 'open_commitment', 'lines'];
  if (named) groupColumns.push('company_name');
  const [groupRow] = await db.run(SELECT.from('jod.mart.CommitmentAgeingGroups')
    .columns(...groupColumns)
    .where({
      version: live.version, company_code: group.company_code, basis: group.basis,
      currency: group.currency, category: group.category, bucket: group.bucket,
    }));
  if (!groupRow) return notFound();

  const [coverageRow] = await db.run(SELECT.from('jod.mart.CommitmentAgeingCoverage')
    .columns('version', 'company_code', 'business_date', 'time_zone', 'metric_revision', 'max_lookback_days',
      'categories', 'included_states', 'included_lines', 'lines_outside_window', 'lines_truncated')
    .where({ version: live.version, company_code: group.company_code }));
  if (!coverageRow) return notFound();

  // Lines has no basis column: the basis chooses the document or local currency column and
  // its exact open amount stays on its own side, never combined with the other basis.
  const currencyColumn = group.basis === 'DOCUMENT' ? 'currency_document' : 'currency_local';
  const lineWhere = {
    version: live.version, company_code: group.company_code, category: group.category,
    bucket: group.bucket, [currencyColumn]: group.currency,
  };
  const skip = boundedSkip(data.skip);
  const top = boundedTop(data.top);
  const [countRow] = await db.run(SELECT.from('jod.mart.CommitmentAgeingLines')
    .columns('count(*) as total')
    .where(lineWhere));
  const counted = integerOf(countRow?.total);
  // The published per-company line list is already capped; the total never exceeds that cap.
  const totalLines = Number.isFinite(counted) ? Math.min(Math.max(0, counted), LINE_ROW_CAP) : 0;
  const lineRows = await db.run(SELECT.from('jod.mart.CommitmentAgeingLines')
    .columns('document_key', 'line_key', 'document_date', 'age_days',
      'open_document', 'currency_document', 'open_local', 'currency_local')
    .where(lineWhere)
    .orderBy('document_key', 'line_key')
    .limit(top, skip));

  const answer: Record<string, unknown> = {
    version: live.version,
    as_of: dateText(coverageRow.business_date),
    company_code: group.company_code,
    basis: group.basis,
    currency: group.currency,
    category: group.category,
    bucket: group.bucket,
    open_commitment: textOf(groupRow.open_commitment),
    lines: integerOf(groupRow.lines),
    total_lines: totalLines,
    truncated: booleanOf(coverageRow.lines_truncated),
    coverage: {
      business_date: dateText(coverageRow.business_date),
      time_zone: textOf(coverageRow.time_zone),
      metric_revision: textOf(coverageRow.metric_revision),
      max_lookback_days: integerOf(coverageRow.max_lookback_days),
      categories: textOf(coverageRow.categories),
      included_states: textOf(coverageRow.included_states),
      included_lines: integerOf(coverageRow.included_lines),
      lines_outside_window: integerOf(coverageRow.lines_outside_window),
      lines_truncated: booleanOf(coverageRow.lines_truncated),
    },
    rows: lineRows.map((row: any) => ({
      document_key: textOf(row.document_key),
      line_key: textOf(row.line_key),
      document_date: dateText(row.document_date),
      age_days: integerOf(row.age_days),
      open_document: textOf(row.open_document),
      currency_document: textOf(row.currency_document),
      open_local: textOf(row.open_local),
      currency_local: textOf(row.currency_local),
    })),
  };
  // Names stay withheld unless the caller's role may see them (scope.ts).
  if (named && groupRow.company_name !== undefined && groupRow.company_name !== null) {
    answer.company_name = textOf(groupRow.company_name);
  }

  // The audit row carries group metadata only, never a document or line key.
  await recordQuery(db, user.id, 'PoAgeingService.detail', JSON.stringify({
    companies,
    group: {
      measure: group.measure, company_code: group.company_code, basis: group.basis,
      currency: group.currency, category: group.category, bucket: group.bucket, version: group.version,
    },
    expected_version: data.expected_version ?? null,
    skip,
    top,
  }));
  return answer;
}

export default class PoAgeingService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('detail', (req: any) => detail((cds as any).db, req));
    return super.init();
  }
}
