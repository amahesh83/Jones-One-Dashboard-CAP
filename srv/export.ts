// Export of Invoiced rows: the same scope and version as the screen, labelled, whole or not at all,
// and recorded before the file leaves.
import { Readable } from 'node:stream';
import cds from '@sap/cds';
import { recordExport } from './audit.ts';
import { toCsv, toXlsx, type Sheet } from './files.ts';
import { formatAmount } from './invoiced.ts';
import { chosenCompanies, refuse } from './scope.ts';
import { checkDates, liveVersion } from './summary.ts';

export const MAX_EXPORT_ROWS = 5000;
const TYPES = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// Company names go only to these roles: admins only until UAT (decision 14).
const namesAllowed = (user: any): boolean =>
  ((cds as any).env.jod?.names_roles ?? ['DASH_Admin']).some((role: string) => user.is(role));

export async function exportLines(db: any, user: any, data: any) {
  const { companies: choice, date_from, date_to, format, expected_version } = data;
  const companies = await chosenCompanies(db, user.id, choice);
  if (format !== 'csv' && format !== 'xlsx') refuse(400, 'format must be csv or xlsx');
  if (!expected_version) refuse(400, 'expected_version is required: the version shown on screen');
  checkDates(date_from, date_to);
  const live = await liveVersion(db, companies);
  if (live.version !== expected_version) {
    refuse(409, 'The data has changed since this view was loaded; refresh and export again', 'VersionChanged');
  }

  const { SELECT } = (cds as any).ql;
  const where: Record<string, unknown> = { version: live.version, company_code: { in: live.published } };
  if (date_from) where.posting_date = { between: date_from, and: date_to };
  // One more than the limit, so "too many" is known without reading them all.
  const found = await db.run(SELECT.from('jod.mart.InvoiceLines').where(where)
    .orderBy('company_code', 'posting_date', 'document_key', 'line_key').limit(MAX_EXPORT_ROWS + 1));
  if (found.length > MAX_EXPORT_ROWS) refuse(422, 'Narrow the filter: more than 5,000 rows', 'TooManyRows');

  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const named = namesAllowed(user);
  const companyNames = new Map<string, string>();
  if (named) {
    for (const r of await db.run(SELECT.from('jod.raw.T001').where({ load_id: live.load_id }))) {
      companyNames.set(r.BUKRS, r.BUTXT);
    }
  }
  const sheet: Sheet = {
    columns: [
      ['company_code', 'text'], ...(named ? [['company_name', 'text'] as ['company_name', 'text']] : []),
      ['posting_date', 'text'], ['document_key', 'text'], ['line_key', 'text'], ['origin', 'text'],
      ['event_kind', 'text'], ['net_document', 'amount'], ['currency_document', 'text'],
      ['net_local', 'amount'], ['currency_local', 'text'], ['reversal_document', 'text'], ['reversal_line', 'text'],
    ],
    rows: found.map((row: any) => ({
      ...row,
      company_name: companyNames.get(row.company_code),
      net_document: formatAmount(String(row.net_document), row.currency_document, decimals),
      net_local: formatAmount(String(row.net_local), row.currency_local, decimals),
    })),
    about: [
      ['product', 'Jones One Dashboard'],
      ['view', 'Invoiced rows'],
      ['definition', 'Signed, net of tax, credits and reversals netted, by posting date. No total across currencies.'],
      ['data_version', String(live.version)],
      ['companies', live.published.join(' ')],
      ['companies_not_published', live.missing.join(' ') || 'none'],
      ['posting_dates', date_from ? `${date_from} to ${date_to}` : 'all'],
      ['company_names', named ? 'shown' : 'withheld'],
      ['exported_at', new Date().toISOString()],
      ['exported_by', user.id],
      ['row_count', String(found.length)],
      ['status', 'unaudited management information'],
    ],
  };
  const file = format === 'csv' ? toCsv(sheet) : toXlsx(sheet);
  // If this fails, the request fails and no file is sent.
  await recordExport(db, user.id, 'Lines',
    { companies: live.published.join(','), date_from: date_from ?? '', date_to: date_to ?? '', format },
    found.length, live.version);
  return {
    value: Readable.from([file]),
    $mediaContentType: TYPES[format as keyof typeof TYPES],
    $mediaContentDispositionFilename: `jod_invoiced_v${live.version}.${format}`,
    $mediaContentDispositionType: 'attachment',
  };
}
