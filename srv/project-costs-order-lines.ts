// The order lines behind a WBS element of the draft project report. Which part of a line is on the element comes from
// the app's allocation of order lines over their account assignments, built from the same load; what was received,
// invoiced and is still open comes from the order ledger and is split in the same proportion.
import cds from '@sap/cds';
import { addTo } from './group.ts';
import { formatAmount } from './invoiced.ts';
import { openOfLine } from './measures/commitmentAgeing.ts';
import { addDecimal, compareDecimal, parseDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { poLedgerLines, type LedgerLine } from './po-ledger.ts';
import { refuse } from './scope.ts';

export const ORDER_PAGE = 50;
const ZERO = parseDecimal('0');
const OPEN_RULES = { categories: ['PO'], included_states: ['ACTIVE'] };

/** `value * part / whole` to the given places, halves away from zero. */
export function portion(value: Decimal, part: Decimal, whole: Decimal, places: number): Decimal {
  const power = (exponent: number): bigint => 10n ** BigInt(exponent);
  let numerator = value.coefficient * part.coefficient;
  let denominator = whole.coefficient;
  const exponent = whole.scale - value.scale - part.scale + places;
  if (exponent >= 0) numerator *= power(exponent); else denominator *= power(-exponent);
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const half = numerator < 0n ? -denominator : denominator;
  return { coefficient: (2n * numerator + half) / (2n * denominator), scale: places };
}

const key = (row: { document_key: string; line_key: string }): string => `${row.document_key}|${row.line_key}`;
const sum = (rows: any[]): Decimal => rows.reduce((total: Decimal, row: any) => addDecimal(total, parseDecimal(String(row.amount))), ZERO);

export interface OrderLinesAsked {
  load_id: string; wbs: string; marker: string | null;
  /** Every company the person holds: an order can belong to another company than its project. */
  held: ReadonlySet<string>;
  names: boolean;
}

export async function orderLines(db: any, asked: OrderLinesAsked): Promise<Record<string, unknown>> {
  const { SELECT } = (cds as any).ql;
  const { load_id, wbs, held } = asked;
  // Allocation rows exist as soon as they are built; only a version that passed its checks says they are right.
  const [checked] = await db.run(SELECT.from('jod.mart.Versions').columns('version')
    .where({ measure: 'allocation', load_id, status: 'checked' }).limit(1));
  if (!checked) return { state: 'NOT_AVAILABLE' };

  const columns = ['company_code', 'document_key', 'line_key', 'account_line', 'currency', 'amount'];
  const here = new Map<string, any[]>();
  for (const row of await db.run(SELECT.from('jod.core.AllocationLines').columns(...columns).where({ load_id, basis: 'DOCUMENT', wbs_element: wbs }))) {
    addTo(here, key(row), row);
  }
  const all = [...here.keys()].sort();
  const seen = all.filter((line) => held.has(here.get(line)![0].company_code));
  let from = 0;
  if (asked.marker) {
    from = seen.indexOf(asked.marker) + 1;
    if (!from) refuse(400, 'No such page');
  }
  const page = seen.slice(from, from + ORDER_PAGE);
  const wanted = page.map((line) => ({ company_code: here.get(line)![0].company_code as string,
    document_key: here.get(line)![0].document_key as string, line_key: here.get(line)![0].line_key as string }));

  const answer = { state: 'READY', total_lines: seen.length, hidden_lines: all.length - seen.length,
    next_marker: from + page.length < seen.length ? page[page.length - 1]! : '' };
  if (!page.length) return { ...answer, rows: [] };

  // Every account share of the lines on this page, so that the part on this element is known.
  const whole = new Map<string, any[]>();
  for (const row of await db.run(SELECT.from('jod.core.AllocationLines').columns(...columns)
    .where({ load_id, basis: 'DOCUMENT', document_key: { in: [...new Set(wanted.map((line) => line.document_key))] } }))) {
    addTo(whole, key(row), row);
  }
  const ledger = await poLedgerLines(db, load_id, wanted);
  const lines = new Map<string, LedgerLine>(ledger.lines.map((line) => [key(line), line]));
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  const decimals: Record<string, number> = Object.fromEntries((await db.run(SELECT.from('jod.raw.TCURX').where({ load_id })))
    .map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  const suppliers = [...new Set(ledger.lines.map((line) => line.vendor).filter(Boolean))];
  const names = new Map<string, string>(asked.names && suppliers.length ? (await db.run(SELECT.from('jod.raw.LFA1')
    .columns('LIFNR', 'NAME1').where({ load_id, MANDT: load.client, LIFNR: { in: suppliers } }))).map((row: any) => [row.LIFNR, row.NAME1]) : []);

  return {
    ...answer,
    rows: page.map((id) => {
      const shares = here.get(id)!;
      const line = lines.get(id);
      const { company_code, document_key, line_key, currency } = shares[0];
      const [part, total] = [sum(shares), sum(whole.get(id)!)];
      const places = decimals[currency] ?? 2;
      const show = (value: Decimal): string => formatAmount(toFixedDecimal(value, value.scale), currency, decimals);
      const alone = whole.get(id)!.length === shares.length;
      // A line that adds up to nothing has no proportion: its amounts are this element's only when all of it is.
      const sign = line?.return_item === 'Y' ? -1n : 1n;
      const split = (value: Decimal | null): string | null => {
        if (value === null) return null;
        if (alone) return show(value);
        return compareDecimal(total, ZERO) === 0 ? null : show(portion(value, part, total, places));
      };
      // Received and invoiced take the sign of a return, as the line's net and open amounts do.
      const signed = (text: string): Decimal => {
        const value = parseDecimal(text);
        return { coefficient: value.coefficient * sign, scale: value.scale };
      };
      const open = line ? openOfLine(line as any, OPEN_RULES)?.document ?? ZERO : null;
      return {
        company_code, document_number: document_key, item: line_key, document_date: line?.document_date || null,
        supplier_code: line?.vendor || null, ...(asked.names ? { supplier_name: names.get(line?.vendor ?? '') ?? null } : {}),
        currency, net: show(part), received: split(line ? signed(line.received_document) : null),
        invoiced: split(line ? signed(line.invoiced_document) : null), open: split(open),
        shared: !alone, deleted: line?.item_state === 'DELETED',
      };
    }),
  };
}
