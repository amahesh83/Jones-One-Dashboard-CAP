export const PEOPLE_RULESET = 'creator-classification-v1';
export const TECHNICAL = 'TECHNICAL';
export const BUSINESS = 'BUSINESS';
export const UNCLASSIFIED = 'UNCLASSIFIED';
export const CREATOR_CLASSIFICATION_UNAVAILABLE =
  'creator classification not available: no technical-creator list supplied';
export const BUSINESS_FLOOR_LABEL =
  'business creator figure is a floor, not a total: creators the identity map does not name as a person are unclassified and are not counted here';

const KINDS = new Set(['PR', 'PO']);
const USER_ID = /^[A-Z0-9._-]{1,12}$/;
const CURRENCY = /^[A-Z]{3}$/;
const MAX_LEDGER_ROWS = 100_000;
const MAX_LIST_ROWS = 5_000;
const MAX_LIST_BYTES = 256 * 1024;
const MAX_AMOUNT_DIGITS = 80;
const MAX_AMOUNT_EXPONENT = 1_000;
const MAX_AMOUNT_ADJUSTED = 1_000;

interface ExactAmount { coefficient: bigint; scale: number }

export interface CreatorRow { company_code: string; document_kind: string; document_key: string; created_on: string; currency_code: string; amount: string; creator_id: string }
export interface IdentityMap { technicalUsers: ReadonlySet<string>; requesterAliases: ReadonlyMap<string, string> }
export interface CreatorList { technical: ReadonlySet<string>; business: ReadonlySet<string> }
export interface CreatorListAudit { offered: number; accepted: number; rejected: number; duplicates: number; technical: number; business: number; supplied: boolean; ruleset: 'creator-list-v1' }
export interface ParsedCreatorList { list: CreatorList; audit: CreatorListAudit }
export interface CreatorGroup { company: string; kind: string; currency: string; classification: string; amount: string; documents: number; basis: 'exact' | 'floor'; label: string; ruleset: string }

export type CreatorSplit =
  | { state: 'not_available'; documents: number; reason: string; ruleset: string }
  | {
      state: 'available';
      documents: number;
      unclassified_documents: number;
      groups: CreatorGroup[];
      business_basis: 'floor';
      business_label: string;
      ruleset: string;
    };

interface ValidDocument { company: string; kind: string; document: string; created: string; currency: string; amount: ExactAmount; creator: string }

function refuse(message: string): never {
  throw new Error(message);
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function validKey(value: string): boolean {
  return Boolean(value) && value === value.trim() && !/[\p{C}\p{Z}]/u.test(value.replace(/ /g, ''));
}

function parseAmount(text: string): ExactAmount {
  const match = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match || text.includes('_')) refuse('Amount must be an exact decimal');
  const exponent = Number(match[3] ?? 0);
  const [whole, fraction = ''] = match[2].replace(/^\./, '0.').split('.');
  const decimalExponent = exponent - fraction.length;
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const adjusted = digits === '0' ? 0 : digits.length - 1 + decimalExponent;
  if (!Number.isInteger(exponent) || Math.abs(decimalExponent) > MAX_AMOUNT_EXPONENT ||
    digits.length > MAX_AMOUNT_DIGITS || Math.abs(adjusted) > MAX_AMOUNT_ADJUSTED) {
    refuse('Amount must be an exact decimal');
  }
  const coefficient = BigInt(digits) * (match[1] === '-' ? -1n : 1n);
  return { coefficient, scale: -decimalExponent };
}

function addAmount(left: ExactAmount, right: ExactAmount): ExactAmount {
  const scale = Math.max(left.scale, right.scale);
  return {
    coefficient: left.coefficient * 10n ** BigInt(scale - left.scale) +
      right.coefficient * 10n ** BigInt(scale - right.scale),
    scale,
  };
}

function amountText(amount: ExactAmount): string {
  const negative = amount.coefficient < 0n;
  const digits = (negative ? -amount.coefficient : amount.coefficient).toString();
  if (amount.scale < 0) {
    const mantissa = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
    return `${negative ? '-' : ''}${mantissa}E+${digits.length - 1 - amount.scale}`;
  }
  const padded = digits.padStart(amount.scale + 1, '0');
  const value = amount.scale ? `${padded.slice(0, -amount.scale)}.${padded.slice(-amount.scale)}` : padded;
  return `${negative && amount.coefficient !== 0n ? '-' : ''}${value}`;
}

function validateIdentities(identities: IdentityMap): void {
  if (!(identities?.technicalUsers instanceof Set) || !(identities?.requesterAliases instanceof Map)) {
    refuse('Identity map required');
  }
  for (const user of identities.technicalUsers) {
    if (typeof user !== 'string' || !USER_ID.test(user)) refuse('Identity map required');
  }
  for (const [alias, user] of identities.requesterAliases) {
    if (typeof alias !== 'string' || !alias || typeof user !== 'string' || !USER_ID.test(user) ||
      identities.technicalUsers.has(user)) refuse('Identity map required');
  }
}

function validateCreatorList(list: CreatorList): { technical: ReadonlySet<string>; business: ReadonlySet<string> } {
  if (!(list?.technical instanceof Set) || !(list?.business instanceof Set)) refuse('Creator list required');
  for (const user of [...list.technical, ...list.business]) {
    if (typeof user !== 'string' || !USER_ID.test(user)) refuse('Creator list required');
  }
  if ([...list.technical].some((user) => list.business.has(user))) refuse('Creator list required');
  return list;
}

/** Parse an owner list; returned audit data contains counts and no keys. */
export function parseCreatorList(text: string): ParsedCreatorList {
  if (typeof text !== 'string' || !text || Buffer.byteLength(text, 'utf8') > MAX_LIST_BYTES) {
    refuse('Creator list must be text within the size limit');
  }
  const rows = text.split(/\r\n|\r|\n/).map((row) => row.trim()).filter(Boolean);
  if (!rows.length) refuse('Creator list is empty');
  if (rows.length > MAX_LIST_ROWS) refuse('Creator list row limit exceeded');
  const choices = new Map<string, string>();
  let rejected = 0;
  let duplicates = 0;
  for (const row of rows) {
    const parts = row.split(',').map((part) => part.trim());
    if (parts.length !== 2 || !['technical', 'business'].includes(parts[1].toLowerCase())) {
      rejected += 1;
      continue;
    }
    if (!/^[\x00-\x7F]*$/.test(parts[0])) {
      rejected += 1;
      continue;
    }
    const creator = parts[0].toUpperCase();
    if (!USER_ID.test(creator)) {
      rejected += 1;
      continue;
    }
    const classification = parts[1].toLowerCase();
    const prior = choices.get(creator);
    if (prior !== undefined) {
      if (prior !== classification) refuse('Creator list supplies two classes for one creator');
      rejected += 1;
      duplicates += 1;
      continue;
    }
    choices.set(creator, classification);
  }
  if (!choices.size) refuse('Creator list has no usable row');
  const technical = new Set([...choices].filter(([, klass]) => klass === 'technical').map(([user]) => user));
  const business = new Set([...choices].filter(([, klass]) => klass === 'business').map(([user]) => user));
  return {
    list: { technical, business },
    audit: {
      offered: rows.length,
      accepted: choices.size,
      rejected,
      duplicates,
      technical: technical.size,
      business: business.size,
      supplied: technical.size > 0,
      ruleset: 'creator-list-v1',
    },
  };
}

function validateRows(rows: readonly CreatorRow[]): ValidDocument[] {
  if (!Array.isArray(rows)) refuse('Creator rows required');
  if (rows.length > MAX_LEDGER_ROWS) refuse('Creator row shape or limit rejected');
  const seen = new Set<string>();
  return rows.map((row) => {
    const columns = ['company_code', 'document_kind', 'document_key', 'created_on', 'currency_code', 'amount', 'creator_id'];
    if (!row || typeof row !== 'object' || Object.keys(row).length !== columns.length ||
      columns.some((column) => typeof row[column as keyof CreatorRow] !== 'string')) {
      refuse('Creator row shape or limit rejected');
    }
    const company = row.company_code;
    const kind = row.document_kind;
    const document = row.document_key;
    const created = row.created_on;
    const currency = row.currency_code;
    const creator = row.creator_id;
    const docKey = `${company}\u0000${kind}\u0000${document}`;
    if (!validKey(company) || !validKey(document) || !KINDS.has(kind) || seen.has(docKey)) {
      refuse('Unknown document kind or duplicate document');
    }
    if (!isIsoDate(created) || !CURRENCY.test(currency) || !USER_ID.test(creator)) {
      refuse('Creation date, currency and creator user ID required');
    }
    seen.add(docKey);
    return { company, kind, document, created, currency, amount: parseAmount(row.amount), creator };
  });
}

function personIds(identities: IdentityMap): Set<string> {
  return new Set(identities.requesterAliases.values());
}

function validateListAgreement(list: CreatorList, identities: IdentityMap): void {
  const people = personIds(identities);
  if ([...list.business].some((user) => identities.technicalUsers.has(user)) ||
    [...list.technical].some((user) => people.has(user))) refuse('Creator list required');
}

function classificationFor(creator: string, identities: IdentityMap, list: CreatorList): string {
  const people = personIds(identities);
  if ((list.business.has(creator) && identities.technicalUsers.has(creator)) ||
    (list.technical.has(creator) && people.has(creator))) refuse('Creator list required');
  if (list.technical.has(creator) || identities.technicalUsers.has(creator)) return TECHNICAL;
  if (list.business.has(creator) || people.has(creator)) return BUSINESS;
  return UNCLASSIFIED;
}

function assertCreatorFree(payload: unknown, creators: readonly string[]): void {
  const text = JSON.stringify(payload);
  if (creators.some((creator) => !/^\d+$/.test(creator) && text.includes(creator))) {
    refuse('A creator aggregate must never carry a creator ID');
  }
}

/** B11: date-scoped document counts and amounts, aggregated without creator IDs. */
export function creatorSplit(
  rows: readonly CreatorRow[],
  options: {
    identities: IdentityMap;
    creatorList: CreatorList;
    companies: ReadonlySet<string>;
    start: string;
    end: string;
  },
): CreatorSplit {
  const { identities, creatorList, companies, start, end } = options;
  validateIdentities(identities);
  const list = validateCreatorList(creatorList);
  validateListAgreement(list, identities);
  if (!(companies instanceof Set) || !companies.size ||
    [...companies].some((company) => typeof company !== 'string' || !validKey(company)) ||
    !isIsoDate(start) || !isIsoDate(end) || end < start) refuse('Explicit company scope and ordered creation-date bounds required');
  const inScope = validateRows(rows).filter((row) => companies.has(row.company) && row.created >= start && row.created <= end);
  if (!list.technical.size && !identities.technicalUsers.size) {
    return {
      state: 'not_available',
      documents: inScope.length,
      reason: CREATOR_CLASSIFICATION_UNAVAILABLE,
      ruleset: PEOPLE_RULESET,
    };
  }
  const totals = new Map<string, { amount: ExactAmount; documents: number }>();
  for (const row of inScope) {
    const classification = classificationFor(row.creator, identities, list);
    const key = `${row.company}\u0000${row.kind}\u0000${row.currency}\u0000${classification}`;
    const previous = totals.get(key);
    totals.set(key, {
      amount: previous ? addAmount(previous.amount, row.amount) : row.amount,
      documents: (previous?.documents ?? 0) + 1,
    });
  }
  const groups: CreatorGroup[] = [...totals].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([key, total]) => {
    const [company, kind, currency, classification] = key.split('\u0000');
    const basis = classification === BUSINESS ? 'floor' : 'exact';
    return {
      company, kind, currency, classification,
      amount: amountText(total.amount),
      documents: total.documents,
      basis,
      label: basis === 'floor' ? BUSINESS_FLOOR_LABEL : '',
      ruleset: PEOPLE_RULESET,
    };
  });
  const split: CreatorSplit = {
    state: 'available',
    documents: groups.reduce((sum, group) => sum + group.documents, 0),
    unclassified_documents: groups.filter((group) => group.classification === UNCLASSIFIED)
      .reduce((sum, group) => sum + group.documents, 0),
    groups,
    business_basis: 'floor',
    business_label: BUSINESS_FLOOR_LABEL,
    ruleset: PEOPLE_RULESET,
  };
  assertCreatorFree(split, inScope.map((row) => row.creator));
  return split;
}
