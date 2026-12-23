import cds from '@sap/cds';
import { settingValue } from './admin-settings.ts';
import { sapDate, tcurxCompleteForLoad } from './source-values.ts';
import { rawCurrencyPlaces } from './problem-values.ts';
import { parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import {
  PEOPLE_REASON_LIMIT, PEOPLE_RULESET, missingSourceFields, sumExactAmounts,
  creatorSplit, type CreatorGroup, type CreatorRow, type CreatorList, type IdentityMap,
} from './measures/people.ts';

export type PeopleInput = {
  rows: readonly CreatorRow[];
  identities: IdentityMap;
  creatorList: CreatorList;
  companies: ReadonlySet<string>;
  start: string;
  end: string;
};
export type PeopleGroup = Omit<CreatorGroup, 'company' | 'kind' | 'currency' | 'amount' | 'creator_id'> & {
  company_code: string; document_kind: string; currency_code: string; amount_text: string;
};
export type PeopleCreatorGroup = PeopleGroup & { creator_id: string };
export type PeopleCoverage = {
  company_code: string; date_from: string; date_to: string; state: 'available' | 'not_available';
  documents: number; unclassified_documents: number | null; reason: string; ruleset: string;
};
export type PeoplePublication = { groups: PeopleGroup[]; coverage: PeopleCoverage[] };

export type PeopleSourceOptions = {
  companies: ReadonlySet<string>;
  start: string;
  end: string;
  identities?: IdentityMap;
  creatorList?: CreatorList;
};

const EMPTY_IDENTITIES = (): IdentityMap => ({ technicalUsers: new Set(), requesterAliases: new Map() });
const EMPTY_CREATOR_LIST = (): CreatorList => ({ technical: new Set(), business: new Set() });

const within = (row: CreatorRow, input: PeopleInput) => input.companies.has(row.company_code) &&
  row.created_on >= input.start && row.created_on <= input.end;
const collectIdentityKeys = (identities: IdentityMap, creatorList: CreatorList) => [
  ...identities.technicalUsers,
  ...identities.requesterAliases.keys(), ...identities.requesterAliases.values(),
  ...creatorList.technical, ...creatorList.business,
];
const identityKeys = (input: PeopleInput) => collectIdentityKeys(input.identities, input.creatorList);

function assertNoDimensionCollisions(output: PeoplePublication, identifiers: Iterable<string>): void {
  const dimensions = new Set([
    ...output.groups.flatMap((row) => [row.company_code, row.document_kind, row.currency_code, row.classification, row.basis]),
    ...output.coverage.flatMap((row) => [row.company_code, row.state, row.ruleset]),
  ]);
  if ([...identifiers].some((id) => dimensions.has(id))) {
    throw new Error('People aggregates cannot expose a creator identifier as a dimension');
  }
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function validKey(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value) && value === value.trim() &&
    !/[\p{C}\p{Z}]/u.test(value.replace(/ /g, ''));
}

function sourceElements(model: any, entity: string): Record<string, any> | null {
  const elements = model?.definitions?.[entity]?.elements;
  return elements && typeof elements === 'object' ? elements : null;
}

/** Table/column availability in the compiled RAW model, in `PEOPLE_REQUIRED_SOURCE_FIELDS` spelling. */
export function availablePeopleSourceFields(model: any): Set<string> {
  const available = new Set<string>();
  const header = sourceElements(model, 'jod.raw.EKKO');
  // EKKO has ERNAM/EKGRP but no creation-date field: BEDAT is the document date and AEDAT is last change.
  for (const field of ['ERNAM', 'EKGRP']) {
    if (header && Object.prototype.hasOwnProperty.call(header, field)) available.add(`EKKO-${field}`);
  }
  const requisition = sourceElements(model, 'jod.raw.EBAN');
  if (requisition) {
    available.add('EBAN');
    for (const field of ['ERDAT', 'ERNAM']) {
      if (Object.prototype.hasOwnProperty.call(requisition, field)) available.add(`EBAN-${field}`);
    }
  }
  if (sourceElements(model, 'jod.raw.T024')) available.add('T024');
  return available;
}

function missingSourceReason(missing: readonly string[]): string {
  let items = '';
  for (const item of missing) {
    const next = items ? `${items}, ${item}` : item;
    if (`creator field not in source: ${next}; owner D7 approval`.length > PEOPLE_REASON_LIMIT) break;
    items = next;
  }
  return `creator field not in source: ${items}; owner D7 approval`;
}

/** Synthetic only: creator IDs are inputs to the in-memory split and never CORE columns. */
export async function buildPeople(db: any, load_id: string, input: PeopleInput): Promise<PeoplePublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (load?.source !== 'synthetic') throw new Error('People publication requires a synthetic load');
  if (!Array.isArray(input?.rows)) {
    throw new Error('People source is required');
  }

  // Call once for the entire scope: exact Decimal output precision depends on all in-scope rows.
  const split = creatorSplit(input.rows, {
    identities: input.identities, creatorList: input.creatorList,
    companies: input.companies, start: input.start, end: input.end,
  });
  const groups: PeopleGroup[] = split.state === 'available' ? split.groups.map((group) => ({
    company_code: group.company, document_kind: group.kind, currency_code: group.currency,
    classification: group.classification, amount_text: group.amount, documents: group.documents,
    basis: group.basis, label: group.label, ruleset: group.ruleset,
  })) : [];
  const creatorGroups = await creatorGroupsFor(db, input.rows, {
    identities: input.identities, creatorList: input.creatorList,
    companies: input.companies, start: input.start, end: input.end,
  }, split.state);
  const inScope = input.rows.filter((row) => within(row, input));
  const coverage: PeopleCoverage[] = [...input.companies].sort().map((company_code) => {
    const companyRows = inScope.filter((row) => row.company_code === company_code);
    const companyGroups = groups.filter((group) => group.company_code === company_code);
    const documents = split.state === 'available'
      ? companyGroups.reduce((sum, group) => sum + group.documents, 0) : companyRows.length;
    if (documents !== companyRows.length) throw new Error('People aggregate counts do not reconcile');
    return {
      company_code, date_from: input.start, date_to: input.end, state: split.state,
      documents, unclassified_documents: split.state === 'available' ? companyGroups
        .filter((group) => group.classification === 'UNCLASSIFIED')
        .reduce((sum, group) => sum + group.documents, 0) : null,
      reason: split.state === 'not_available' ? split.reason : '', ruleset: split.ruleset,
    };
  });
  const publication = { groups, coverage };
  assertNoDimensionCollisions(publication, [...inScope.map((row) => row.creator_id), ...identityKeys(input)]);

  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const [existing] = await tx.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }));
    const [existingCreator] = await tx.run(SELECT.from('jod.core.PeopleCreatorGroups').where({ load_id }));
    if (currentLoad?.source !== 'synthetic') throw new Error('People publication requires a synthetic load');
    if (existing || existingCreator) throw new Error('People load has already been built');
    if (groups.length) await tx.run(INSERT.into('jod.core.PeopleGroups').entries(groups.map((row) => ({ load_id, ...row }))));
    if (creatorGroups.length) await tx.run(INSERT.into('jod.core.PeopleCreatorGroups').entries(creatorGroups.map((row) => ({ load_id, ...row }))));
    await tx.run(INSERT.into('jod.core.PeopleCoverage').entries(coverage.map((row) => ({ load_id, ...row }))));
  });
  return publication;
}

/** Creator-level People groups only when the admin setting allows showing creator IDs. */
async function creatorGroupsFor(
  db: any,
  rows: readonly CreatorRow[],
  options: Pick<PeopleInput, 'identities' | 'creatorList' | 'companies' | 'start' | 'end'> & { listUnclassified?: boolean },
  state: 'available' | 'not_available',
): Promise<PeopleCreatorGroup[]> {
  if (state !== 'available' || (await settingValue(db, 'people.show_creator')) !== true) return [];
  const detail = creatorSplit(rows, { ...options, splitByCreator: true });
  if (detail.state !== 'available') return [];
  return detail.groups.map((group) => ({
    creator_id: group.creator_id!,
    company_code: group.company, document_kind: group.kind, currency_code: group.currency,
    classification: group.classification, amount_text: group.amount, documents: group.documents,
    basis: group.basis, label: group.label, ruleset: group.ruleset,
  }));
}

// Coverage.reason is 120 characters and may also carry the requisition note.
const NO_LIST_NOTE = 'no technical-creator list, all unclassified';

/** SAP stores two decimals; the amount shown is shifted by the currency's own places (TCURX). */
async function externalAmounts(db: any, load_id: string, rows: CreatorRow[]): Promise<CreatorRow[]> {
  const { SELECT } = (cds as any).ql;
  const currencies = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id }));
  const places = new Map<string, unknown>(currencies.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  const complete = await tcurxCompleteForLoad(db, load_id);
  return rows.map((row) => {
    const decimals = rawCurrencyPlaces(row.currency_code, places, complete, {
      company_code: row.company_code, table_name: 'TCURX', field_name: 'CURRDEC', currency_document: row.currency_code,
    });
    return { ...row, amount: toFixedDecimal(shiftDecimal(parseDecimal(row.amount), 2 - decimals), decimals) };
  });
}

type RawHeader = Record<string, any>;
type RawItem = Record<string, any>;

function groupByHeader(items: RawItem[]): Map<string, RawItem[]> {
  const byHeader = new Map<string, RawItem[]>();
  for (const item of items) {
    const key = String(item.EBELN ?? '');
    if (!key) continue;
    const list = byHeader.get(key) ?? [];
    list.push(item);
    byHeader.set(key, list);
  }
  return byHeader;
}

/** PO creator rows from EKKO headers and their EKPO lines. Exported so the dormant path can be tested. */
export function buildPoCreatorRows(headers: RawHeader[], itemsByHeader: Map<string, RawItem[]>): CreatorRow[] {
  const rows: CreatorRow[] = [];
  for (const header of headers) {
    const document = String(header.EBELN ?? '').trim();
    if (!document) throw new Error('People source PO header has a blank document key');
    const headerCurrency = String(header.WAERS ?? '').trim();
    // PO activity is on EKKO.BEDAT, the document date; EKKO has no creation date.
    const created = sapDate(header.BEDAT);
    if (created === null) throw new Error('People source header has no document date');
    const creator = String(header.ERNAM ?? '').trim();
    const currencyAmounts = new Map<string, string[]>();
    for (const item of itemsByHeader.get(document) ?? []) {
      // Owner decision A24b excludes deleted PO items from amounts: skip any EKPO line with LOEKZ set.
      if (String(item.LOEKZ ?? '').trim() !== '') continue;
      const lineCurrency = String(item.WAERS ?? '').trim() || headerCurrency;
      const amounts = currencyAmounts.get(lineCurrency) ?? [];
      amounts.push(String(item.NETWR ?? '0'));
      currencyAmounts.set(lineCurrency, amounts);
    }
    if (!currencyAmounts.size) currencyAmounts.set(headerCurrency, []);
    const multipleCurrencies = currencyAmounts.size > 1;
    for (const [currency, amounts] of [...currencyAmounts].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
      rows.push({
        company_code: String(header.BUKRS),
        document_kind: 'PO',
        document_key: multipleCurrencies && currency !== headerCurrency ? `${document}#${currency}` : document,
        created_on: created,
        currency_code: currency,
        amount: sumExactAmounts(amounts),
        creator_id: creator,
      });
    }
  }
  return rows;
}

/** PR rows only exist when a future load carries EBAN with ERDAT and ERNAM (EBAN has ERDAT). */
export function buildPrCreatorRows(requisitions: RawItem[], companies: ReadonlySet<string>, start: string, end: string): CreatorRow[] {
  const documents = new Map<string, { company: string; document: string; created: string; creator: string; currencies: Map<string, string[]> }>();
  let incomplete = 0;
  for (const row of requisitions) {
    const company = String(row.BUKRS ?? '');
    if (!companies.has(company)) continue;
    const created = sapDate(row.ERDAT);
    if (created === null) {
      incomplete += 1;
      continue;
    }
    if (created < start || created > end) continue;
    const document = String(row.BANFN ?? '').trim();
    const creator = String(row.ERNAM ?? '').trim();
    const currency = String(row.WAERS ?? '').trim();
    if (!document || !creator || !currency) {
      incomplete += 1;
      continue;
    }
    const key = `${company}\u0000${document}`;
    const entry = documents.get(key) ?? { company, document, created, creator, currencies: new Map<string, string[]>() };
    const amounts = entry.currencies.get(currency) ?? [];
    amounts.push(String(row.PREIS ?? '0'));
    entry.currencies.set(currency, amounts);
    documents.set(key, entry);
  }
  // Fail closed: never understate requisitions by silently dropping items without creator/currency/date.
  if (incomplete) {
    throw new Error(`Requisition items with blank creator, currency or creation date: ${incomplete}`);
  }
  const rows: CreatorRow[] = [];
  for (const entry of documents.values()) {
    const multipleCurrencies = entry.currencies.size > 1;
    for (const [currency, amounts] of [...entry.currencies].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
      rows.push({
        company_code: entry.company,
        document_kind: 'PR',
        document_key: multipleCurrencies ? `${entry.document}#${currency}` : entry.document,
        created_on: entry.created,
        currency_code: currency,
        amount: sumExactAmounts(amounts),
        creator_id: entry.creator,
      });
    }
  }
  return rows;
}

function requisitionNote(available: Set<string>): string {
  if (!available.has('EBAN')) return 'requisition activity not available: EBAN not in source';
  const missing = ['EBAN-ERDAT', 'EBAN-ERNAM'].filter((field) => !available.has(field));
  return missing.length ? `requisition activity not available: ${missing.join(', ')} not in source` : '';
}

/**
 * People from a load's own RAW rows. PO headers become creator rows at header grain on the
 * document-date basis (`EKKO.BEDAT`, explicitly not a creation date); creator IDs stay in
 * memory and reach CORE only when the admin enables `people.show_creator`. With that switch on
 * and no technical-creator list, every creator is listed as unclassified; with it off and no
 * list, only the document count is published. Without EKKO creator values the publication
 * keeps the unavailable state naming the missing source fields.
 */
export async function buildPeopleFromLoad(
  db: any, load_id: string, options: PeopleSourceOptions,
): Promise<PeoplePublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const companies = options?.companies;
  if (!(companies instanceof Set) || !companies.size ||
    [...companies].some((company) => !validKey(company)) ||
    !isIsoDate(options.start) || !isIsoDate(options.end) || options.end < options.start) {
    throw new Error('Explicit company scope and ordered creation-date bounds required');
  }
  const { start, end } = options;

  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const headerRows: RawHeader[] = await db.run(
    SELECT.from('jod.raw.EKKO').where({ load_id, source: load.source, MANDT: load.client }),
  );
  const headers = headerRows.filter((row) => {
    if (!companies.has(row.BUKRS) || row.BSTYP !== 'F') return false;
    const documentDate = sapDate(row.BEDAT);
    return documentDate !== null && documentDate >= start && documentDate <= end;
  });
  const documentKeys = new Map<string, Set<string>>();
  for (const company of companies) documentKeys.set(company, new Set());
  for (const header of headers) {
    const document = String(header.EBELN ?? '').trim();
    if (!document) throw new Error('People source PO header has a blank document key');
    documentKeys.get(String(header.BUKRS))?.add(document);
  }

  const available = availablePeopleSourceFields((db as any).model ?? (cds as any).model);
  const creatorFields = ['EKKO-ERNAM', 'EKKO-EKGRP'];
  const hasCreatorFields = creatorFields.every((field) => available.has(field));
  const hasCreatorValue = headers.some((header) => String(header.ERNAM ?? '').trim() !== '');
  if (!hasCreatorValue) for (const field of creatorFields) available.delete(field);
  const creatorReady = hasCreatorFields && hasCreatorValue;
  const sortedCompanies = [...companies].sort();

  const write = async (publication: PeoplePublication, creatorGroups: PeopleCreatorGroup[] = []) => {
    await db.tx(async (tx: any) => {
      const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
      const [existingCoverage] = await tx.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }));
      const [existingGroup] = await tx.run(SELECT.from('jod.core.PeopleGroups').where({ load_id }));
      const [existingCreator] = await tx.run(SELECT.from('jod.core.PeopleCreatorGroups').where({ load_id }));
      if (!currentLoad) throw new Error('Unknown load');
      if (existingCoverage || existingGroup || existingCreator) throw new Error('People load has already been built');
      if (publication.groups.length) {
        await tx.run(INSERT.into('jod.core.PeopleGroups').entries(
          publication.groups.map((row) => ({ load_id, ...row })),
        ));
      }
      if (creatorGroups.length) {
        await tx.run(INSERT.into('jod.core.PeopleCreatorGroups').entries(
          creatorGroups.map((row) => ({ load_id, ...row })),
        ));
      }
      await tx.run(INSERT.into('jod.core.PeopleCoverage').entries(
        publication.coverage.map((row) => ({ load_id, ...row })),
      ));
    });
  };

  if (!creatorReady) {
    const reason = missingSourceReason(missingSourceFields(available));
    const publication: PeoplePublication = {
      groups: [],
      coverage: sortedCompanies.map((company_code) => ({
        company_code, date_from: start, date_to: end, state: 'not_available',
        documents: documentKeys.get(company_code)!.size, unclassified_documents: null,
        reason, ruleset: PEOPLE_RULESET,
      })),
    };
    await write(publication);
    return publication;
  }

  const itemRows: RawItem[] = await db.run(
    SELECT.from('jod.raw.EKPO').where({ load_id, source: load.source, MANDT: load.client }),
  );
  let rows = buildPoCreatorRows(headers, groupByHeader(itemRows));
  if (available.has('EBAN') && available.has('EBAN-ERDAT') && available.has('EBAN-ERNAM')) {
    const requisitions: RawItem[] = await db.run(
      SELECT.from('jod.raw.EBAN').where({ load_id, source: load.source, MANDT: load.client }),
    );
    rows.push(...buildPrCreatorRows(requisitions, companies, start, end));
  }

  const identities = options.identities ?? EMPTY_IDENTITIES();
  const creatorList = options.creatorList ?? EMPTY_CREATOR_LIST();
  const noList = !creatorList.technical.size && !identities.technicalUsers.size;
  const listUnclassified = noList && (await settingValue(db, 'people.show_creator')) === true;
  // Only a publication that carries amounts needs the currencies' places.
  if (!noList || listUnclassified) rows = await externalAmounts(db, load_id, rows);
  const split = creatorSplit(rows, { identities, creatorList, companies, start, end, listUnclassified });
  const groups: PeopleGroup[] = split.state === 'available' ? split.groups.map((group) => ({
    company_code: group.company, document_kind: group.kind, currency_code: group.currency,
    classification: group.classification, amount_text: group.amount, documents: group.documents,
    basis: group.basis, label: group.label, ruleset: group.ruleset,
  })) : [];
  const inScopeRows = rows.filter((row) => companies.has(row.company_code) &&
    row.created_on >= start && row.created_on <= end);
  const note = [listUnclassified ? NO_LIST_NOTE : '', requisitionNote(available)].filter(Boolean).join('; ');
  const coverage: PeopleCoverage[] = sortedCompanies.map((company_code) => {
    const companyGroups = groups.filter((group) => group.company_code === company_code);
    if (split.state === 'available') {
      const documents = companyGroups.reduce((sum, group) => sum + group.documents, 0);
      const companyRows = inScopeRows.filter((row) => row.company_code === company_code).length;
      if (documents !== companyRows) throw new Error('People aggregate counts do not reconcile');
      return {
        company_code, date_from: start, date_to: end, state: 'available', documents,
        unclassified_documents: companyGroups.filter((group) => group.classification === 'UNCLASSIFIED')
          .reduce((sum, group) => sum + group.documents, 0),
        reason: note, ruleset: split.ruleset,
      };
    }
    return {
      company_code, date_from: start, date_to: end, state: 'not_available',
      documents: documentKeys.get(company_code)!.size, unclassified_documents: null,
      reason: split.reason, ruleset: split.ruleset,
    };
  });
  const publication = { groups, coverage };
  assertNoDimensionCollisions(publication, [
    ...inScopeRows.map((row) => row.creator_id), ...collectIdentityKeys(identities, creatorList),
  ]);
  const creatorGroups = await creatorGroupsFor(db, rows, {
    identities, creatorList, companies, start, end, listUnclassified,
  }, split.state);
  await write(publication, creatorGroups);
  return publication;
}
