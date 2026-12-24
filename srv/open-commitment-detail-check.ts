// Conditions P1 to P7 of docs/drill-down-pilot-contract.md: may the published order lines of one company be shown
// under one Open Commitment group? An equal total is not enough (a missing line and a missing return of the same size
// leave it unchanged), and counts and sums cannot see two equal orders stored in each other's place, so every line of
// the company is also checked against its own date and its own order.
//
// The caller reads both live versions once and passes them in: nothing here looks up "the live one" again. The number
// of reads is fixed, every read is limited to the one company, and the database counts and adds.
import cds from '@sap/cds';
import { AGEING_SETTINGS } from '../load/run-now.ts';
import {
  ageingBandNames, ageOfLine, commitmentAgeBucket, outsideWindow,
} from './measures/commitmentAgeing.ts';
import { addDecimal, compareDecimal, parseDecimal } from './measures/decimal.ts';
import { PO_CATEGORY } from './po-ledger.ts';

export type Condition = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7';

export interface ClickedGroup {
  company_code: string;
  basis: 'DOCUMENT' | 'LOCAL';
  currency: string;
  category: string;
  open: { version: number; load_id: string };
  /** Null when Commitment Ageing is not published for the selection. */
  ageing: { version: number; load_id: string } | null;
}

const LINES = 'jod.core.CommitmentAgeingLines';

const amount = (value: unknown) => parseDecimal(String(value));
const same = (left: unknown, right: unknown) => compareDecimal(amount(left), amount(right)) === 0;
const day = (value: unknown) => String(value).slice(0, 10);
// A date the calendar does not have (30 February) is read as a later day by the arithmetic, so it is refused by name.
const realDate = (value: string) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
// A driver may answer a Boolean as false, 0 or their text; anything else does not prove the list is whole.
const NOT_CUT: unknown[] = [false, 0, '0', 'false'];
const count = () => ({ func: 'count', args: [{ val: 1 }], as: 'lines' });
const aggregate = (func: string, column: string, as: string) => ({ func, args: [{ ref: ['l', column] }], as });

/** The first condition that does not hold, or `null` when all do. No rows may be shown for anything but `null`. */
export async function failedCondition(db: any, group: ClickedGroup): Promise<Condition | null> {
  const { SELECT } = (cds as any).ql;
  const { company_code, basis, currency, category, open, ageing } = group;
  if (!ageing || ageing.load_id !== open.load_id) return 'P1';
  const load_id = ageing.load_id;

  const [coverage] = await db.run(SELECT.from('jod.mart.CommitmentAgeingCoverage')
    .where({ version: ageing.version, company_code }));
  if (!coverage || Number(coverage.lines_outside_window) !== 0 || !NOT_CUT.includes(coverage.lines_truncated)) return 'P2';

  const [stored] = await db.run(SELECT.from(LINES).columns(count()).where({ load_id, company_code }));
  if (Number(stored.lines) !== Number(coverage.included_lines)) return 'P3';

  const [currencyColumn, amountColumn] = basis === 'LOCAL'
    ? ['currency_local', 'open_local'] : ['currency_document', 'open_document'];
  const [bands, published, parent] = await Promise.all([
    db.run(SELECT.from(LINES)
      .columns('bucket', count(), { func: 'sum', args: [{ ref: [amountColumn] }], as: 'total' })
      .where({ load_id, company_code, [currencyColumn]: currency, category }).groupBy('bucket')),
    db.run(SELECT.from('jod.mart.CommitmentAgeingGroups')
      .where({ version: ageing.version, basis, company_code, currency, category })),
    db.run(SELECT.from('jod.mart.OpenCommitmentGroups')
      .where({ version: open.version, basis, company_code, currency, category })),
  ]);
  const byBand = new Map<string, any>(published.map((row: any) => [row.bucket, row]));
  if (bands.length !== byBand.size || bands.some((band: any) => {
    const row = byBand.get(band.bucket);
    return !row || Number(row.lines) !== Number(band.lines) || !same(row.open_commitment, band.total);
  })) return 'P4';

  // With no band at all this is the real zero: P4 has shown there is no line either, and the group must say zero.
  const total = published.reduce((sum: any, row: any) => addDecimal(sum, amount(row.open_commitment)), amount(0));
  if (!parent.length || compareDecimal(total, amount(parent[0].open_commitment)) !== 0) return 'P5';

  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) return 'P7';
  const rawKey = { load_id, source: load.source, MANDT: load.client };
  const [company] = await db.run(SELECT.from('jod.raw.T001').where({ ...rawKey, BUKRS: company_code }));
  const kinds = await db.run(lineKinds(rawKey, load_id, company_code));

  const names = ageingBandNames(AGEING_SETTINGS.bucket_upper_days);
  const window = { ...AGEING_SETTINGS, max_lookback_days: Number(coverage.max_lookback_days) };
  const agedRight = (kind: any) => {
    const age = ageOfLine(day(kind.document_date), day(coverage.business_date));
    return realDate(day(kind.document_date)) && Number(kind.age_days) === age && !outsideWindow(age, window)
      && kind.bucket === commitmentAgeBucket(age, window, names);
  };
  if (coverage.metric_revision !== AGEING_SETTINGS.metric_revision || !kinds.every(agedRight)) return 'P6';

  const matchesOrder = (kind: any) => Number(kind.orders) === Number(kind.lines)
    && Number(kind.items) === Number(kind.lines)
    && kind.BUKRS === company_code
    && String(kind.BEDAT).trim() === day(kind.document_date).replaceAll('-', '')
    && kind.WAERS === kind.currency_document
    && PO_CATEGORY[kind.BSTYP] === kind.category
    && kind.currency_local === company?.WAERS
    && (kind.RETPO === 'X'
      ? Number(kind.document_high) <= 0 && Number(kind.local_high) <= 0
      : Number(kind.document_low) >= 0 && Number(kind.local_low) >= 0);
  return kinds.every(matchesOrder) ? null : 'P7';
}

// Every line of the company beside its order and item, grouped by all that P6 and P7 look at, so that each rule is
// applied once to each kind of line and not once to each line. A left join: a line with no order or no item stays,
// and is seen by the count of orders or items falling short of the count of lines.
function lineKinds(rawKey: { load_id: string; source: string; MANDT: string }, load_id: string, company_code: string) {
  const of = (alias: string) => [
    { ref: [alias, 'load_id'] }, '=', { ref: ['l', 'load_id'] }, 'and',
    { ref: [alias, 'source'] }, '=', { val: rawKey.source }, 'and',
    { ref: [alias, 'MANDT'] }, '=', { val: rawKey.MANDT }, 'and',
    { ref: [alias, 'EBELN'] }, '=', { ref: ['l', 'document_key'] },
  ];
  const grouped = [
    ...['document_date', 'age_days', 'bucket', 'currency_document', 'currency_local', 'category']
      .map((column) => ({ ref: ['l', column] })),
    ...['BUKRS', 'BEDAT', 'WAERS', 'BSTYP'].map((column) => ({ ref: ['o', column] })),
    { ref: ['i', 'RETPO'] },
  ];
  const orders = { join: 'left', args: [{ ref: [LINES], as: 'l' }, { ref: ['jod.raw.EKKO'], as: 'o' }], on: of('o') };
  return {
    SELECT: {
      from: {
        join: 'left',
        args: [orders, { ref: ['jod.raw.EKPO'], as: 'i' }],
        on: [...of('i'), 'and', { ref: ['i', 'EBELP'] }, '=', { ref: ['l', 'line_key'] }],
      },
      columns: [
        ...grouped, count(),
        { func: 'count', args: [{ ref: ['o', 'EBELN'] }], as: 'orders' },
        { func: 'count', args: [{ ref: ['i', 'EBELN'] }], as: 'items' },
        aggregate('min', 'open_document', 'document_low'), aggregate('max', 'open_document', 'document_high'),
        aggregate('min', 'open_local', 'local_low'), aggregate('max', 'open_local', 'local_high'),
      ],
      where: [{ ref: ['l', 'load_id'] }, '=', { val: load_id }, 'and',
        { ref: ['l', 'company_code'] }, '=', { val: company_code }],
      groupBy: grouped,
    },
  };
}
