// CORE Invoiced from one RAW load (docs/measures/invoiced.md). Joins and selects here;
// every sign, tax and exclusion rule stays in invoiced.ts.
import cds from '@sap/cds';
import { calculateInvoiced, normalizeSourceRows, type InvoiceOptions, type SourceRow } from './invoiced.ts';
import { addDecimal, compareDecimal, parseDecimal } from './measures/decimal.ts';
import { calculateSupplierClasses } from './measures/supplier-classes.ts';
import { tcurxCompleteForLoad } from './source-values.ts';

// The reference app's default purchasing document categories: purchase orders only.
const PO_CATEGORIES = ['F'];

type Raw = Record<string, string>;

export async function buildInvoiced(db: any, load_id: string): Promise<void> {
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

  const currencies = Object.fromEntries(t001.map((r) => [r.BUKRS, r.WAERS]));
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

  // PO-based: invoice receipts in PO history, checked against their invoice header.
  const receipts: Array<{ vendor: string; row: SourceRow }> = [];
  for (const r of ekbe.filter((e) => e.VGABE === '2')) {
    const order = orders.get(r.EBELN);
    if (!order) throw new Error('PO history without a purchase order header');
    if (!PO_CATEGORIES.includes(order.BSTYP)) {
      skip(order.BUKRS, `Invoice receipts: purchasing document category ${order.BSTYP} not selected`);
      continue;
    }
    const header = headers.get(invoice(r));
    receipts.push({ vendor: order.LIFNR, row: {
      source: 'PO', company_code: order.BUKRS, header_company_code: header?.BUKRS ?? null, status: header?.RBSTAT,
      document_key: `MM-${invoice(r)}`, line_key: [r.EBELN, r.EBELP, r.ZEKKN, r.VGABE, r.BUZEI].join('-'),
      posting_date: r.BUDAT, purchase_order: r.EBELN, debit_credit: r.SHKZG,
      document_amount: r.WRBTR, currency_document: r.WAERS,
      local_amount: r.DMBTR, currency_local: r.HSWAE, company_currency: currencies[order.BUKRS],
    } });
  }
  // As the reference does: a document whose countable lines disagree on vendor, currency or date is left out whole.
  const countable = ({ row }: { row: SourceRow }) =>
    row.header_company_code === row.company_code && row.status === '5' && row.currency_local === row.company_currency;
  const signatures = new Map<string, Set<string>>();
  const documentOf = (row: SourceRow) => `${row.company_code}\0${row.document_key}`;
  for (const { vendor, row } of receipts.filter(countable)) {
    const found = signatures.get(documentOf(row)) ?? new Set<string>();
    signatures.set(documentOf(row), found.add([vendor, row.currency_document, row.posting_date].join('|')));
  }
  const mixed = new Set([...signatures].filter(([, found]) => found.size > 1).map(([key]) => key));
  for (const key of mixed) skip(key.split('\0')[0], 'Invoice documents: lines for different PO vendors, currencies or dates');
  const sources = receipts.filter(({ row }) => !mixed.has(documentOf(row))).map(({ row }) => row);
  const supplierByLine = new Map<string, string | null>();
  const sourceKey = (row: Pick<SourceRow, 'company_code' | 'document_key' | 'line_key'>) =>
    JSON.stringify([row.company_code, row.document_key, row.line_key]);
  for (const { vendor, row } of receipts) supplierByLine.set(sourceKey(row), vendor || null);

  // Non-PO type B: RBCO G/L lines of invoice documents without PO lines.
  const withPoLines = new Set(rseg.map(invoice));
  const withReceipts = new Set(ekbe.filter((e) => e.VGABE === '2').map(invoice));
  for (const r of rbco) {
    const header = headers.get(invoice(r));
    if (!header) throw new Error('RBCO line without an invoice header');
    const company = header.BUKRS;
    if (!currencies[company]) throw new Error('Company without a currency in T001');
    const has_po_lines = withPoLines.has(invoice(r));
    // PO amounts come from EKBE: receipts without RSEG rows would count the invoice twice.
    if (!has_po_lines && withReceipts.has(invoice(r))) {
      throw new Error('Invoice document counted as both PO-based and non-PO');
    }
    // RBCO carries no local amount, so only a line already in company currency has one. Never converted.
    if (!has_po_lines && header.RBSTAT === '5' && header.WAERS !== currencies[company]) {
      skip(company, 'G/L lines: foreign currency, no local amount available');
      continue;
    }
    sources.push({
      source: 'GL', company_code: company, status: header.RBSTAT, has_po_lines,
      document_key: `MM-${invoice(r)}`, line_key: `${r.BUZEI}-${r.COBL_NR}`, posting_date: header.BUDAT,
      debit_credit: r.SHKZG, document_amount: r.WRBTR, currency_document: header.WAERS,
      local_amount: r.WRBTR, currency_local: header.WAERS, company_currency: currencies[company],
    });
    supplierByLine.set(sourceKey({ company_code: company, document_key: `MM-${invoice(r)}`,
      line_key: `${r.BUZEI}-${r.COBL_NR}` }), header.LIFNR || null);
  }

  // Non-PO type A: FI vendor lines, open and cleared.
  const documents = new Map(bkpf.map((r) => [`${r.BUKRS}-${invoice(r)}`, r]));
  const items = new Set<string>();
  for (const r of [...bsik, ...bsak]) {
    const item = `${r.BUKRS}-${invoice(r)}-${r.BUZEI}`;
    if (items.has(item)) throw new Error('A vendor item is both open and cleared');
    items.add(item);
    const header = documents.get(`${r.BUKRS}-${invoice(r)}`);
    if (!header) throw new Error('Vendor line without an accounting document header');
    sources.push({
      source: 'VENDOR', company_code: r.BUKRS, document_key: `FI-${invoice(r)}`, line_key: r.BUZEI,
      posting_date: header.BUDAT, debit_credit: r.SHKZG, posting_key: r.BSCHL, special_gl: r.UMSKZ,
      accounting_type: header.AWTYP, document_amount: r.WRBTR, tax_document: r.WMWST ?? '0',
      local_amount: r.DMBTR, tax_local: r.MWSTS ?? '0', tax_code: r.MWSKZ,
      currency_document: r.WAERS, currency_local: currencies[r.BUKRS], company_currency: currencies[r.BUKRS],
    });
    supplierByLine.set(sourceKey({ company_code: r.BUKRS, document_key: `FI-${invoice(r)}`, line_key: r.BUZEI }), r.LIFNR || null);
  }

  const { rows, exclusions, diagnostics } = normalizeSourceRows(sources, options);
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
  const storedRows = rows.map((row) => ({ ...row, supplier_key: supplierByLine.get(sourceKey(row)) ?? null }));
  const notes = [
    ...[...exclusions, ...skipped.values()].map((n) => ({ ...n, kind: 'excluded' })),
    ...diagnostics.map((n) => ({ ...n, kind: 'flagged' })),
  ].map(({ company_code, kind, reason, count }) => ({ load_id, company_code, kind, reason, items: count }));
  await db.tx(async (tx: any) => {
    if (storedRows.length) await tx.run(INSERT.into('jod.core.InvoiceLines').entries(storedRows.map((row) => ({ load_id, ...row }))));
    if (notes.length) await tx.run(INSERT.into('jod.core.InvoiceNotes').entries(notes));
  });
}
