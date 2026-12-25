export const PEOPLE_RULESET = 'creator-classification-v1';
export const TECHNICAL = 'TECHNICAL';
export const BUSINESS = 'BUSINESS';
export const UNCLASSIFIED = 'UNCLASSIFIED';
export const CREATOR_CLASSIFICATION_UNAVAILABLE =
  'creator classification not available: no technical-creator list supplied';
export const BUSINESS_FLOOR_LABEL =
  'business creator figure is a floor, not a total: creators the identity map does not name as a person are unclassified and are not counted here';
// Source contract for real creator/classification activity. EKKO-ERNAM/EKGRP, EBAN (without
// ERNAM/AFNAM) and T024 are now in RAW. The PO date basis is EKKO-BEDAT (document date); EKKO
// has no creation date (AEDAT is last change), so nothing here is labelled a creation date.
export const PEOPLE_REQUIRED_SOURCE_FIELDS = [
  'EKKO-ERNAM', 'EKKO-EKGRP', 'EBAN', 'T024',
] as const;
export const PEOPLE_REASON_LIMIT = 120;

/** Which of the People source contract items are absent from the supplied table/column names. */
export function missingSourceFields(
  available: ReadonlySet<string> | readonly string[] = [],
): string[] {
  const present = new Set<string>(available);
  return PEOPLE_REQUIRED_SOURCE_FIELDS.filter((field) => !present.has(field));
}

/** Exact decimal sum of amount texts in the creator ledger's Decimal-compatible syntax. */
export function sumExactAmounts(amounts: readonly string[]): string {
  if (!Array.isArray(amounts)) refuse('Amounts must be an array');
  if (!amounts.length) return '0';
  const parsed = amounts.map((text) => parseAmount(text));
  const scale = Math.max(...parsed.map((amount) => amount.scale));
  let coefficient = 0n;
  for (const amount of parsed) {
    coefficient += amount.coefficient * 10n ** BigInt(scale - amount.scale);
  }
  return amountText({ coefficient, scale });
}

const KINDS = new Set(['PR', 'PO']);
const USER_ID = /^[A-Z0-9._-]{1,12}$/;
const CURRENCY = /^[A-Z]{3}$/;
const MAX_LIST_BYTES = 256 * 1024;
const MAX_AMOUNT_DIGITS = 80;
const MAX_AMOUNT_EXPONENT = 1_000;
const MAX_AMOUNT_ADJUSTED = 1_000;
const DECIMAL_ZEROES = [
  0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6,
  0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090, 0x17e0,
  0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620,
  0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30, 0x11066,
  0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0, 0x11730,
  0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x11f50, 0x16a60, 0x16ac0, 0x16b50,
  0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e4f0, 0x1e950,
  0x1fbf0,
];
const DECIMAL_DIGITS = new Map<number, string>(DECIMAL_ZEROES.flatMap((zero) =>
  Array.from({ length: 10 }, (_, digit) => [zero + digit, String(digit)] as const)));

interface ExactAmount { coefficient: bigint; scale: number }

export interface CreatorRow { company_code: string; document_kind: string; document_key: string; created_on: string; currency_code: string; amount: string; creator_id: string }
export interface IdentityMap { technicalUsers: ReadonlySet<string>; requesterAliases: ReadonlyMap<string, string> }
export interface CreatorList { technical: ReadonlySet<string>; business: ReadonlySet<string> }
export interface CreatorListAudit { offered: number; accepted: number; rejected: number; duplicates: number; technical: number; business: number; supplied: boolean; ruleset: 'creator-list-v1' }
export interface ParsedCreatorList { list: CreatorList; audit: CreatorListAudit }
export interface CreatorGroup { company: string; kind: string; currency: string; classification: string; amount: string; documents: number; basis: 'exact' | 'floor'; label: string; ruleset: string; creator_id?: string }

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

function normalizeDecimalDigits(value: string): string {
  return Array.from(value, (character) => {
    const codePoint = character.codePointAt(0)!;
    return DECIMAL_DIGITS.get(codePoint) ?? character;
  }).join('');
}

// Match Decimal's surrounding whitespace: it strips U+001C–U+0020 and U+0085, but not U+FEFF.
const AMOUNT_PADDING = /^[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g;

function parseAmount(text: string): ExactAmount {
  if (typeof text !== 'string' || text.includes('_')) refuse('Amount must be an exact decimal');
  const normalized = normalizeDecimalDigits(text.replace(AMOUNT_PADDING, ''));
  const match = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/.exec(normalized);
  if (!match) refuse('Amount must be an exact decimal');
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

function roundAmount(amount: ExactAmount, precision: number): ExactAmount {
  const digits = (amount.coefficient < 0n ? -amount.coefficient : amount.coefficient).toString().length;
  if (digits <= precision) return amount;
  const dropped = digits - precision;
  const divisor = 10n ** BigInt(dropped);
  const remainder = amount.coefficient % divisor;
  let coefficient = amount.coefficient / divisor;
  const remainderTwice = (remainder < 0n ? -remainder : remainder) * 2n;
  if (remainderTwice > divisor || (remainderTwice === divisor &&
    (coefficient < 0n ? -coefficient : coefficient) % 2n === 1n)) {
    coefficient += amount.coefficient < 0n ? -1n : 1n;
  }
  let scale = amount.scale - dropped;
  if ((coefficient < 0n ? -coefficient : coefficient).toString().length > precision) {
    coefficient /= 10n;
    scale -= 1;
  }
  return { coefficient, scale };
}

function addAmount(left: ExactAmount, right: ExactAmount, precision: number): ExactAmount {
  const scale = Math.max(left.scale, right.scale);
  return roundAmount({
    coefficient: left.coefficient * 10n ** BigInt(scale - left.scale) +
      right.coefficient * 10n ** BigInt(scale - right.scale),
    scale,
  }, precision);
}

function amountText(amount: ExactAmount): string {
  const negative = amount.coefficient < 0n;
  const digits = (negative ? -amount.coefficient : amount.coefficient).toString();
  const exponent = -amount.scale;
  const adjusted = digits.length - 1 + exponent;
  if (exponent > 0 || adjusted < -6) {
    const mantissa = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
    return `${negative ? '-' : ''}${mantissa}E${adjusted >= 0 ? '+' : ''}${adjusted}`;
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
  const rows = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).map((row) => row.trim()).filter(Boolean);
  if (!rows.length) refuse('Creator list is empty');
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
  const seen = new Set<string>();
  return rows.map((row) => {
    const columns = ['company_code', 'document_kind', 'document_key', 'created_on', 'currency_code', 'amount', 'creator_id'];
    if (!row || typeof row !== 'object' || Object.keys(row).length !== columns.length ||
      columns.some((column) => typeof row[column as keyof CreatorRow] !== 'string')) {
      refuse('Creator row shape rejected');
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

/** The class `creatorSplit` gives each creator with these lists, for work that needs it line by line. */
export function creatorClassifier(identities: IdentityMap, creatorList: CreatorList): (creator: string) => string {
  const list = validateCreatorList(creatorList);
  if (!list.technical.size && !identities.technicalUsers.size) return () => UNCLASSIFIED;
  return (creator) => classificationFor(creator, identities, list);
}

// The only fields an aggregate of creator classes holds. A creator ID has no field, and each dimension must come from
// its own list. Nothing is searched for by its text, so a user called like a company, a currency or "PO" is counted
// like anyone else.
const AGGREGATE_FIELDS = new Set(['company', 'kind', 'currency', 'classification', 'amount', 'documents', 'basis', 'label', 'ruleset']);

function assertCreatorFree(groups: readonly CreatorGroup[], companies: ReadonlySet<string>, currencies: ReadonlySet<string>): void {
  if (groups.some((group) => Object.keys(group).some((field) => !AGGREGATE_FIELDS.has(field)) ||
    !companies.has(group.company) || !KINDS.has(group.kind) || !currencies.has(group.currency) ||
    ![TECHNICAL, BUSINESS, UNCLASSIFIED].includes(group.classification))) {
    refuse('A creator aggregate may hold only its listed fields');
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
    /** Also keep each creator's ID in the group key and output (only after admin opt-in). */
    splitByCreator?: boolean;
    /** With no technical key, still list the activity, every creator unclassified: no technical/business split. */
    listUnclassified?: boolean;
  },
): CreatorSplit {
  const { identities, creatorList, companies, start, end, splitByCreator = false, listUnclassified = false } = options;
  validateIdentities(identities);
  const list = validateCreatorList(creatorList);
  validateListAgreement(list, identities);
  if (!(companies instanceof Set) || !companies.size ||
    [...companies].some((company) => typeof company !== 'string' || !validKey(company)) ||
    !isIsoDate(start) || !isIsoDate(end) || end < start) refuse('Explicit company scope and ordered creation-date bounds required');
  const inScope = validateRows(rows).filter((row) => companies.has(row.company) && row.created >= start && row.created <= end);
  const noTechnicalKey = !list.technical.size && !identities.technicalUsers.size;
  if (noTechnicalKey && !listUnclassified) {
    return {
      state: 'not_available',
      documents: inScope.length,
      reason: CREATOR_CLASSIFICATION_UNAVAILABLE,
      ruleset: PEOPLE_RULESET,
    };
  }
  let precision = 28;
  if (inScope.length) {
    let lowestExponent = Infinity;
    let highestAdjusted = -Infinity;
    for (const row of inScope) {
      const exponent = -row.amount.scale;
      const digits = (row.amount.coefficient < 0n ? -row.amount.coefficient : row.amount.coefficient).toString().length;
      // A zero contributes its exponent to the precision requirement, like Python Decimal.
      const adjusted = digits - 1 + exponent;
      lowestExponent = Math.min(lowestExponent, exponent);
      highestAdjusted = Math.max(highestAdjusted, adjusted);
    }
    precision = Math.max(precision, highestAdjusted - lowestExponent + String(inScope.length).length + 2);
  }
  const totals = new Map<string, { amount: ExactAmount; documents: number }>();
  for (const row of inScope) {
    // Without a technical key nobody can be told from a system account, so no one is called business either.
    const classification = noTechnicalKey ? UNCLASSIFIED : classificationFor(row.creator, identities, list);
    const key = `${row.company}\u0000${row.kind}\u0000${row.currency}\u0000${classification}${splitByCreator ? `\u0000${row.creator}` : ''}`;
    const previous = totals.get(key);
    totals.set(key, {
      amount: addAmount(previous?.amount ?? { coefficient: 0n, scale: 0 }, row.amount, precision),
      documents: (previous?.documents ?? 0) + 1,
    });
  }
  const groups: CreatorGroup[] = [...totals].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([key, total]) => {
    const [company, kind, currency, classification, creator_id] = key.split('\u0000');
    const basis = classification === BUSINESS ? 'floor' : 'exact';
    return {
      company, kind, currency, classification,
      ...(splitByCreator ? { creator_id } : {}),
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
  if (!splitByCreator) assertCreatorFree(groups, companies, new Set(inScope.map((row) => row.currency)));
  return split;
}
