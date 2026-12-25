// CORE Invoiced from one RAW load (docs/measures/invoiced.md). Joins and selects here;
// every sign, tax and exclusion rule stays in invoiced.ts.
import cds from '@sap/cds';
import { eurBuild, eurLine, loadRates, translationDate } from './eur.ts';
import { calculateInvoiced, normalizeSourceRows, type InvoiceOptions, type SourceRow } from './invoiced.ts';
import { addDecimal, compareDecimal, parseDecimal } from './measures/decimal.ts';
import { calculateSupplierClasses } from './measures/supplier-classes.ts';
import { sapBlank, tcurxCompleteForLoad } from './source-values.ts';
import { contribution, type MeasureException } from './measure-exceptions.ts';
import { RunProblem } from './run-problems.ts';
import { assertIndicator, compositeValue, loadYearFor, orphanClassByGjahr, parseRawAmount, stopped, type RawContext } from './problem-values.ts';

// The reference app's default purchasing document categories: purchase orders only.
const PO_CATEGORIES = ['F'];

type Raw = Record<string, string>;

/** What the Invoiced build lists (blank currency or date) for the F2 writers. */
export interface InvoicedBuild { exceptions: MeasureException[] }

export async function buildInvoiced(db: any, load_id: string): Promise<InvoicedBuild> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  // Client filter on every read; TCURX is the one table without a client.
  const read = (table: string): Promise<Raw[]> => db.run(SELECT.from(`jod.raw.${table}`)
    .where(table === 'TCURX' ? { load_id } : { load_id, MANDT: load.client }));
  const tables = ['T001', 'TCURX', 'EKKO', 'RBKP', 'RSEG', 'RBCO', 'BKPF', 'BSIK', 'BSAK'];
  // Only invoice receipts (history kind 2) are ever used from EKBE, so the other half of it is never read into memory.
  const [[t001, tcurx, ekko, rbkp, rseg, rbco, bkpf, bsik, bsak], ekbe] = await Promise.all([
    Promise.all(tables.map(read)),
    db.run(SELECT.from('jod.raw.EKBE').where({ load_id, MANDT: load.client, VGABE: '2' })) as Promise<Raw[]>,
  ]);

  // T001 is configuration and SAP blank includes all spaces (§3): a blank company currency is missing, never a currency code.
  const currencies: Record<string, string> = Object.fromEntries(t001.map((r) => [r.BUKRS, sapBlank(r.WAERS) ? '' : String(r.WAERS).trim()]));
  // Raw CURRDEC values (null kept null, not Number(null) = 0) so the shared helper in invoiced.ts
  // can refuse a present-but-unusable row; completeness is threaded from this load's LoadLog row.
  const options: InvoiceOptions = {
    company_currencies: currencies,
    currency_decimals: Object.fromEntries(tcurx.map((r) => [r.CURRKEY, r.CURRDEC == null ? null : Number(r.CURRDEC)])) as Record<string, number>,
    tcurx_complete: await tcurxCompleteForLoad(db, load_id),
  };
  const skipped = new Map<string, { company_code: string; reason: string; count: number }>();
  const skip = (company_code: string, reason: string) => {
    const key = `${company_code}\0${reason}`;
    const entry = skipped.get(key) ?? { company_code, reason, count: 0 };
    entry.count += 1;
    skipped.set(key, entry);
  };
  const invoice = (r: Raw) => `${r.GJAHR}-${r.BELNR}`;
  const headers = new Map(rbkp.map((r) => [invoice(r), r]));
  const orders = new Map(ekko.map((r) => [r.EBELN, r]));

  // Window orphans (F7): a child whose header is not in this load is judged by its own GJAHR
  // against the load year (read once, only when an orphan is actually met); other-year orphans
  // are listed complete with no control contribution, in-year or unjudgeable ones STOP named,
  // and a blank/malformed year STOPs as malformed. `orphanExceptions` rides the stage's
  // persistMeasureExceptions channel (RunProblems by run, DataNotes by load) like the F6 lists.
  const orphanExceptions: MeasureException[] = [];
  let invoicedLoadYear: string | null | undefined;
  const invoicedOrphanClass = async (gjahr: unknown) => {
    if (invoicedLoadYear === undefined) invoicedLoadYear = await loadYearFor(db, load_id);
    return orphanClassByGjahr(gjahr, invoicedLoadYear);
  };
  const orphanRecord = (base: Record<string, string>, gjahr: unknown) => ({
    ...base, value: compositeValue({ gjahr: gjahr == null ? null : String(gjahr) }),
  });
  // Raw amounts are prevalidated before any valuation (DQ-9/16): a blank is `blank_amount_text`,
  // a malformed value `malformed_value`, both naming table, field and document. A null tax keeps
  // its SAP default of 0 (the one null-only default §11.1 #3 keeps); '' is a blank and STOPs.
  const rawAmount = (value: unknown, ctx: RawContext): string => { parseRawAmount(value, ctx); return String(value); };
  const rawTax = (value: unknown, ctx: RawContext): string => (value == null ? '0' : rawAmount(value, ctx));

  // PO-based: invoice receipts in PO history, checked against their invoice header.
  const receipts: Array<{ vendor: string; row: SourceRow }> = [];
  for (const r of ekbe.filter((e) => e.VGABE === '2')) {
    const order = orders.get(r.EBELN);
    if (!order) {
      const cls = await invoicedOrphanClass(r.GJAHR);
      const record = orphanRecord({
        table_name: 'EKBE', field_name: 'EBELN', document: `MM-${invoice(r)}`,
        item: [r.EBELN, r.EBELP, r.ZEKKN, r.VGABE, r.BUZEI].join('-'),
      }, r.GJAHR);
      if (cls === 'malformed') {
        throw new RunProblem('malformed_value', [{ ...record, field_name: 'GJAHR', value: String(r.GJAHR ?? 'blank') }]);
      }
      if (cls === 'stop') throw stopped('orphan_item', [record]);
      orphanExceptions.push({ code: 'orphan_item', record, contributions: [] });
      continue;
    }
    if (!PO_CATEGORIES.includes(order.BSTYP)) {
      skip(order.BUKRS, `Invoice receipts: purchasing document category ${order.BSTYP} not selected`);
      continue;
    }
    const header = headers.get(invoice(r));
    const lineKey = [r.EBELN, r.EBELP, r.ZEKKN, r.VGABE, r.BUZEI].join('-');
    const documentKey = `MM-${invoice(r)}`;
    assertIndicator(r.SHKZG, ['S', 'H'], { company_code: String(order.BUKRS), table_name: 'EKBE', field_name: 'SHKZG',
      document: documentKey, item: lineKey });
    receipts.push({ vendor: order.LIFNR, row: {
      source: 'PO', company_code: order.BUKRS, header_company_code: header?.BUKRS ?? null, status: header?.RBSTAT,
      document_key: documentKey, line_key: lineKey,
      posting_date: r.BUDAT, purchase_order: r.EBELN, debit_credit: r.SHKZG,
      document_amount: rawAmount(r.WRBTR, { company_code: String(order.BUKRS), table_name: 'EKBE', field_name: 'WRBTR',
        document: documentKey, item: lineKey, currency_document: r.WAERS }),
      currency_document: r.WAERS,
      local_amount: rawAmount(r.DMBTR, { company_code: String(order.BUKRS), table_name: 'EKBE', field_name: 'DMBTR',
        document: documentKey, item: lineKey, currency_document: r.HSWAE }),
      currency_local: r.HSWAE, company_currency: currencies[order.BUKRS],
    } });
  }
  // As the reference does: a document whose countable lines disagree on vendor, currency or date is left out whole.
  // A line with a blank currency or date is extracted before this: it is listed for its own reason, never swallowed
  // by the whole-document signature skip (docs/blank-source-values.md §11.2 F6).
  const blankish = (row: SourceRow) =>
    sapBlank(row.currency_document) || sapBlank(row.currency_local) || sapBlank(row.posting_date) || String(row.posting_date) === '00000000';
  const countable = ({ row }: { row: SourceRow }) =>
    row.header_company_code === row.company_code && row.status === '5' && row.currency_local === row.company_currency;
  const signatures = new Map<string, Set<string>>();
  const documentOf = (row: SourceRow) => `${row.company_code}\0${row.document_key}`;
  for (const { vendor, row } of receipts.filter(({ row }) => !blankish(row)).filter(countable)) {
    const found = signatures.get(documentOf(row)) ?? new Set<string>();
    signatures.set(documentOf(row), found.add([vendor, row.currency_document, row.posting_date].join('|')));
  }
  const mixed = new Set([...signatures].filter(([, found]) => found.size > 1).map(([key]) => key));
  for (const key of mixed) skip(key.split('\0')[0], 'Invoice documents: lines for different PO vendors, currencies or dates');
  const sources = receipts.filter(({ row }) => blankish(row) || !mixed.has(documentOf(row))).map(({ row }) => row);
  const supplierByLine = new Map<string, string | null>();
  const sourceKey = (row: Pick<SourceRow, 'company_code' | 'document_key' | 'line_key'>) =>
    JSON.stringify([row.company_code, row.document_key, row.line_key]);
  for (const { vendor, row } of receipts) supplierByLine.set(sourceKey(row), vendor || null);

  // Non-PO type B: RBCO G/L lines of invoice documents without PO lines.
  const withPoLines = new Set(rseg.map(invoice));
  const withReceipts = new Set(ekbe.filter((e) => e.VGABE === '2').map(invoice));
  const extraExceptions: MeasureException[] = [];
  // A month from a SAP DATS value, or undefined when blank/invalid (a listed row is never forced into a period).
  const monthOf = (value: unknown): string | undefined => {
    const text = String(value ?? '');
    if (!/^\d{8}$/.test(text) || text === '00000000' || text.startsWith('0000')) return undefined;
    const day = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
    const parsed = new Date(`${day}T00:00:00Z`);
    return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== day ? undefined : day.slice(0, 7);
  };
  for (const r of rbco) {
    const header = headers.get(invoice(r));
    if (!header) {
      const cls = await invoicedOrphanClass(r.GJAHR);
      const record = orphanRecord({
        table_name: 'RBCO/RBKP', field_name: 'BELNR', document: `MM-${invoice(r)}`,
        item: `${r.BUZEI}-${r.COBL_NR}`,
      }, r.GJAHR);
      if (cls === 'malformed') {
        throw new RunProblem('malformed_value', [{ ...record, field_name: 'GJAHR', value: String(r.GJAHR ?? 'blank') }]);
      }
      if (cls === 'stop') throw stopped('orphan_item', [record]);
      orphanExceptions.push({ code: 'orphan_item', record, contributions: [] });
      continue;
    }
    const company = header.BUKRS;
    // T001 is configuration: name it as a RunProblem, never a bare message (the other builds already do).
    // A blank (including all spaces) is missing; a present but unusable code stays malformed, never missing.
    if (!currencies[company]) {
      throw new RunProblem('company_currency_missing', [{ company_code: String(company), table_name: 'T001', field_name: 'WAERS' }]);
    }
    if (!/^[A-Z]{3}$/.test(currencies[company])) {
      throw new RunProblem('malformed_value', [{ company_code: String(company), table_name: 'T001', field_name: 'WAERS', value: currencies[company] }]);
    }
    const documentKey = `MM-${invoice(r)}`;
    const itemKey = `${r.BUZEI}-${r.COBL_NR}`;
    const has_po_lines = withPoLines.has(invoice(r));
    // PO amounts come from EKBE: receipts without RSEG rows would count the invoice twice.
    if (!has_po_lines && withReceipts.has(invoice(r))) {
      throw new Error('Invoice document counted as both PO-based and non-PO');
    }
    // A blank invoice currency is listed (blank_document_currency), never treated as a foreign currency.
    // RBCO-WRBTR is a document-currency amount (field evidence: RBCO-WRBTR with currency DRSEG-WAERS,
    // docs/field-evidence.md) and there is no evidence it is the company currency: with no header currency
    // the document currency is unknown, so nothing is valued - not even a LOCAL amount.
    if (!has_po_lines && header.RBSTAT === '5' && sapBlank(header.WAERS)) {
      assertIndicator(r.SHKZG, ['S', 'H'], { company_code: String(company), table_name: 'RBCO/RBKP', field_name: 'SHKZG',
        document: documentKey, item: itemKey });
      if (sapBlank(r.WRBTR)) {
        throw new RunProblem('blank_amount_text', [{ company_code: String(company), table_name: 'RBCO/RBKP', field_name: 'WRBTR',
          document: documentKey, item: itemKey }]);
      }
      const period = monthOf(header.BUDAT);
      extraExceptions.push({
        code: 'blank_document_currency',
        record: { company_code: company, table_name: 'RBCO/RBKP', field_name: 'WAERS', document: documentKey,
          item: itemKey, value: '(blank)', count: 1 },
        contributions: [contribution({ set: 'total', company_code: company, basis: 'UNVALUED', period, currency: 'XXX' })],
      });
      continue;
    }
    if (!has_po_lines && header.RBSTAT === '5' && header.WAERS !== currencies[company]) {
      skip(company, 'G/L lines: foreign currency, no local amount available');
      continue;
    }
    // The counted branch validates its amount exactly like the blank-currency branch (F7 review):
    // a blank or malformed RBCO-WRBTR is a named STOP with the invoice document and RBCO line,
    // never the bare decimal() sentence normalizeSourceRows would throw for it (DQ-9/DQ-16).
    const amount = rawAmount(r.WRBTR, { company_code: String(company), table_name: 'RBCO/RBKP', field_name: 'WRBTR',
      document: documentKey, item: itemKey, currency_document: sapBlank(header.WAERS) ? undefined : String(header.WAERS) });
    sources.push({
      source: 'GL', company_code: company, status: header.RBSTAT, has_po_lines,
      document_key: documentKey, line_key: itemKey, posting_date: header.BUDAT,
      debit_credit: r.SHKZG, document_amount: amount, currency_document: header.WAERS,
      local_amount: amount, currency_local: header.WAERS, company_currency: currencies[company],
    });
    supplierByLine.set(sourceKey({ company_code: company, document_key: documentKey,
      line_key: itemKey }), header.LIFNR || null);
  }

  // Non-PO type A: FI vendor lines, open and cleared.
  const documents = new Map(bkpf.map((r) => [`${r.BUKRS}-${invoice(r)}`, r]));
  const items = new Set<string>();
  for (const r of [...bsik, ...bsak]) {
    const item = `${r.BUKRS}-${invoice(r)}-${r.BUZEI}`;
    if (items.has(item)) throw new Error('A vendor item is both open and cleared');
    items.add(item);
    const header = documents.get(`${r.BUKRS}-${invoice(r)}`);
    if (!header) {
      const cls = await invoicedOrphanClass(r.GJAHR);
      const record = orphanRecord({
        company_code: String(r.BUKRS), table_name: 'BSIK/BSAK', field_name: 'BELNR',
        document: `FI-${invoice(r)}`, item: String(r.BUZEI),
      }, r.GJAHR);
      if (cls === 'malformed') {
        throw new RunProblem('malformed_value', [{ ...record, field_name: 'GJAHR', value: String(r.GJAHR ?? 'blank') }]);
      }
      if (cls === 'stop') throw stopped('orphan_item', [record]);
      orphanExceptions.push({ code: 'orphan_item', record, contributions: [] });
      continue;
    }
    const documentKey = `FI-${invoice(r)}`;
    const localCurrency = currencies[r.BUKRS];
    assertIndicator(r.SHKZG, ['S', 'H'], { company_code: String(r.BUKRS), table_name: 'BSIK/BSAK', field_name: 'SHKZG',
      document: documentKey, item: String(r.BUZEI) });
    sources.push({
      source: 'VENDOR', company_code: r.BUKRS, document_key: documentKey, line_key: r.BUZEI,
      posting_date: header.BUDAT, debit_credit: r.SHKZG, posting_key: r.BSCHL, special_gl: r.UMSKZ,
      accounting_type: header.AWTYP,
      document_amount: rawAmount(r.WRBTR, { company_code: String(r.BUKRS), table_name: 'BSIK/BSAK', field_name: 'WRBTR',
        document: documentKey, item: String(r.BUZEI), currency_document: r.WAERS }),
      tax_document: rawTax(r.WMWST, { company_code: String(r.BUKRS), table_name: 'BSIK/BSAK', field_name: 'WMWST',
        document: documentKey, item: String(r.BUZEI), currency_document: r.WAERS }),
      local_amount: rawAmount(r.DMBTR, { company_code: String(r.BUKRS), table_name: 'BSIK/BSAK', field_name: 'DMBTR',
        document: documentKey, item: String(r.BUZEI), currency_document: localCurrency }),
      tax_local: rawTax(r.MWSTS, { company_code: String(r.BUKRS), table_name: 'BSIK/BSAK', field_name: 'MWSTS',
        document: documentKey, item: String(r.BUZEI), currency_document: localCurrency }),
      tax_code: r.MWSKZ,
      currency_document: r.WAERS, currency_local: localCurrency, company_currency: localCurrency,
    });
    supplierByLine.set(sourceKey({ company_code: r.BUKRS, document_key: `FI-${invoice(r)}`, line_key: r.BUZEI }), r.LIFNR || null);
  }

  const normalized = normalizeSourceRows(sources, options);
  const { rows, exclusions, diagnostics } = normalized;
  // The whole ledger must validate before any of it is written. Row caps are for lists, never totals.
  const invoicedGroups = calculateInvoiced(rows, { ...options, max_rows: rows.length || 1 }).groups;
  const classRows = rows.flatMap((row) => {
    const supplier_key = supplierByLine.get(sourceKey(row)) ?? null;
    return [
      { basis: 'DOCUMENT' as const, company_code: row.company_code, currency: row.currency_document,
        supplier_key, amount: row.net_document, row_key: `${row.document_key}/${row.line_key}` },
      { basis: 'LOCAL' as const, company_code: row.company_code, currency: row.currency_local,
        supplier_key, amount: row.net_local, row_key: `${row.document_key}/${row.line_key}` },
    ];
  });
  const supplierGroups = calculateSupplierClasses(classRows).groups;
  const invoicedByClassGroup = new Map<string, ReturnType<typeof parseDecimal>>();
  for (const group of invoicedGroups) {
    const key = JSON.stringify([group.basis, group.company_code, group.currency]);
    invoicedByClassGroup.set(key, addDecimal(invoicedByClassGroup.get(key) ?? parseDecimal('0'), parseDecimal(group.total)));
  }
  if (supplierGroups.length !== invoicedByClassGroup.size || supplierGroups.some((group) => {
    const key = JSON.stringify([group.basis, group.company_code, group.currency]);
    const invoiced = invoicedByClassGroup.get(key);
    return !invoiced || compareDecimal(parseDecimal(group.invoiced), invoiced) !== 0;
  })) throw new Error('Supplier classes do not reconcile to Invoiced');
  // Group currency EUR (decision 37). A supplier invoice has no translation date of its own: it is that of the
  // accounting document SAP made from it (BKPF with AWTYP RMRP and AWKEY = invoice number and year).
  const rates = await loadRates(db, load_id);
  const eur = rates && eurBuild(rates, load_id, 'invoiced');
  const fromInvoice = new Map<string, { WWERT: string; BLART: string }>();
  for (const header of bkpf.filter((r) => r.AWTYP === 'RMRP')) {
    const key = `${header.BUKRS}\0${header.AWKEY}`;
    const before = fromInvoice.get(key);
    // Two documents that disagree give no date (the posting date is used, and counted) and no document type.
    const agreed = (name: 'WWERT' | 'BLART') =>
      (!before || before[name] === String(header[name] ?? '') ? String(header[name] ?? '') : '');
    fromInvoice.set(key, { WWERT: agreed('WWERT'), BLART: agreed('BLART') });
  }
  const accountingOf = ({ company_code, document_key }: { company_code: string; document_key: string }) => {
    const [kind, year, number] = document_key.split('-');
    return kind === 'FI' ? documents.get(`${company_code}-${year}-${number}`)
      : fromInvoice.get(`${company_code}\0${number}${year}`);
  };
  const storedRows = rows.map((row) => ({
    ...row, supplier_key: supplierByLine.get(sourceKey(row)) ?? null,
    document_type: String(accountingOf(row)?.BLART ?? '').trim() || null,
    ...(eur ? eurLine(eur, row.company_code, {
      local: row.net_local, currency_local: row.currency_local, document: row.net_document,
      currency_document: row.currency_document,
    }, translationDate(accountingOf(row)?.WWERT, row.posting_date)) : {}),
  }));
  const notes = [
    ...[...exclusions, ...skipped.values()].map((n) => ({ ...n, kind: 'excluded' })),
    ...diagnostics.map((n) => ({ ...n, kind: 'flagged' })),
  ].map(({ company_code, kind, reason, count }) => ({ load_id, company_code, kind, reason, items: count }));
  await db.tx(async (tx: any) => {
    if (storedRows.length) await tx.run(INSERT.into('jod.core.InvoiceLines').entries(storedRows.map((row) => ({ load_id, ...row }))));
    if (notes.length) await tx.run(INSERT.into('jod.core.InvoiceNotes').entries(notes));
    const used = eur?.ratesUsed() ?? [];
    const gaps = eur?.gaps() ?? [];
    if (used.length) await tx.run(INSERT.into('jod.core.EurRatesUsed').entries(used));
    if (gaps.length) await tx.run(INSERT.into('jod.core.EurGaps').entries(gaps));
  });
  return { exceptions: [...normalized.exceptions, ...extraExceptions, ...orphanExceptions] };
}
