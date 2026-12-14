import cds from '@sap/cds';
import { calculateCommitted, type CommittedControl, type CommittedRow } from './measures/committed.ts';
import { parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';

const SETTINGS = { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] };
const CATEGORIES: Record<string, string> = { F: 'PO', K: 'CONTRACT', L: 'SCHEDULING_AGREEMENT', A: 'RFQ' };

const isoDate = (value: string) => {
  if (!/^\d{8}$/.test(value) || value === '00000000') throw new Error('Committed PO document date is invalid');
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
};

type SapItem = { LOEKZ?: string; RETPO?: string };
type SapOrder = { MEMORY?: string; FRGRL?: string };

export function committedState(item: SapItem, order: SapOrder): CommittedRow['item_state'] {
  const deletion = item.LOEKZ ?? '';
  if (!['', 'L', 'S'].includes(deletion)) throw new Error('Unknown LOEKZ deletion indicator');
  if (deletion === 'L') throw new Error('Committed deleted-line history adapter requires EKBE validation');
  if (!['', 'X'].includes(item.RETPO ?? '') || !['', 'X'].includes(order.MEMORY ?? '') ||
    !['', 'X'].includes(order.FRGRL ?? '')) throw new Error('Unknown Committed source flag');
  return order.MEMORY === 'X' ? 'HELD' : deletion === 'S' ? 'BLOCKED' :
    order.FRGRL === 'X' ? 'UNRELEASED' : 'ACTIVE';
}

/**
 * `year` limits the build to the PO cohort of that year (PO date in the year). A real load also holds older POs that
 * the year's invoice and receipt events point to; they belong to the receipts and invoices, not to Committed.
 */
export async function buildCommitted(db: any, load_id: string, controls: CommittedControl[], options: { year?: string } = {}): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const read = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, MANDT: load.client }));
  const [headers, items, companies, currencies] = await Promise.all([
    read('EKKO'), read('EKPO'), read('T001'), db.run(SELECT.from('jod.raw.TCURX').where({ load_id })),
  ]);
  const orders = new Map(headers.map((row: any) => [row.EBELN, row]));
  const companyCurrency = Object.fromEntries(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const places = Object.fromEntries(currencies.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  const decimals = (currency: string) => {
    const value = places[currency] ?? 2;
    if (!Number.isInteger(value) || value < 0 || value > 6) throw new Error('Unsupported Committed currency precision');
    return value;
  };
  const inCohort = (order: any): boolean => !options.year || String(order.BEDAT ?? '').startsWith(options.year);
  const rows: CommittedRow[] = items.filter((item: any) => {
    const order = orders.get(item.EBELN) as any;
    return !order || inCohort(order);
  }).map((item: any) => {
    const order = orders.get(item.EBELN) as any;
    if (!order) throw new Error('Committed PO item has no header');
    const currency = order.WAERS;
    if (!/^[A-Z]{3}$/.test(currency) || !companyCurrency[order.BUKRS]) throw new Error('Committed currency is missing');
    if (currency !== companyCurrency[order.BUKRS]) throw new Error('Committed foreign-currency adapter requires verified WKURS/TCURF mapping');
    const deletion = item.LOEKZ ?? '';
    const state = committedState(item, order);
    const rawAmount = String(item.NETWR);
    const amount = toFixedDecimal(shiftDecimal(parseDecimal(rawAmount), 2 - decimals(currency)), decimals(currency));
    return {
      company_code: order.BUKRS, document_key: item.EBELN, line_key: item.EBELP,
      document_date: isoDate(order.BEDAT), document_category: CATEGORIES[order.BSTYP] ?? order.BSTYP,
      item_state: state, return_item: item.RETPO === 'X' ? 'Y' : 'N',
      net_document: amount, currency_document: currency, net_local: amount, currency_local: companyCurrency[order.BUKRS],
      consumed_document: '', consumed_local: '', loekz: deletion,
    };
  });
  const groups = calculateCommitted(rows, {
    settings: SETTINGS, companies: [...new Set(rows.map((row) => row.company_code))],
    currency_decimals: Object.fromEntries([...new Set(rows.flatMap((row) => [row.currency_document, row.currency_local]))]
      .map((currency) => [currency, decimals(currency)])),
    company_currencies: companyCurrency, controls,
  });
  const included = new Map<string, string>();
  for (const group of groups) for (const [document, line] of group.row_keys) {
    included.set(JSON.stringify([group.company_code, group.category, document, line]), group.category);
  }
  const byKey = new Map(rows.map((row) => [`${row.company_code}\0${row.document_key}\0${row.line_key}`, row]));
  const entries = [...included].map(([identity, category]) => {
    const [company_code, , document_key, line_key] = JSON.parse(identity);
    const row = byKey.get(`${company_code}\0${document_key}\0${line_key}`)!;
    const signed = (value: string) => toFixedDecimal({ ...parseDecimal(value),
      coefficient: parseDecimal(value).coefficient * (row.return_item === 'Y' ? -1n : 1n) }, 6);
    return { load_id, company_code, document_key, line_key, category, document_date: row.document_date,
      amount_document: signed(row.net_document), currency_document: row.currency_document,
      amount_local: signed(row.net_local), currency_local: row.currency_local };
  });
  const coverage = new Map<string, { load_id: string; company_code: string; period: string; basis: string;
    currency: string; eligible_lines: number }>();
  const coverageKey = (company_code: string, period: string, basis: string, currency: string) =>
    JSON.stringify([company_code, period, basis, currency]);
  for (const row of rows) for (const [basis, currency] of [
    ['DOCUMENT', row.currency_document], ['LOCAL', row.currency_local],
  ]) {
    const period = row.document_date.slice(0, 7);
    const key = coverageKey(row.company_code, period, basis, currency);
    if (!coverage.has(key)) coverage.set(key, { load_id, company_code: row.company_code, period, basis, currency, eligible_lines: 0 });
  }
  for (const entry of entries) {
    const row = byKey.get(`${entry.company_code}\0${entry.document_key}\0${entry.line_key}`)!;
    for (const [basis, currency] of [['DOCUMENT', entry.currency_document], ['LOCAL', entry.currency_local]]) {
      const key = coverageKey(entry.company_code, entry.document_date.slice(0, 7), basis, currency);
      const found = coverage.get(key);
      if (!found) throw new Error('Committed eligible line has no source coverage');
      found.eligible_lines += 1;
    }
  }
  const coverageRows = [...coverage.values()];
  await db.tx(async (tx: any) => {
    if (entries.length) await tx.run(INSERT.into('jod.core.CommittedLines').entries(entries));
    if (coverageRows.length) await tx.run(INSERT.into('jod.core.CommittedCoverage').entries(coverageRows));
  });
}
