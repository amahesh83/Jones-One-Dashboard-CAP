// Export of any scoped measure's rows: the same scope and version as the screen, labelled, whole or
// not at all, and recorded before the file leaves.
//
// To export a measure, make its service entity a plain projection of its MART view (no filter, rename or
// calculation: the file must hold what the screen holds), annotate it (see srv/invoiced-service.cds) and call
// exportRows(db, user, data, '<Service>.<Entity>', this) from a function of that service (the service
// passes itself, and can export only its own entities):
//   @jod.export.measure    the measure name used for publishing
//   @jod.export.view       what the file says it holds
//   @jod.export.definition one sentence on how the numbers are defined
//   @jod.export.file       start of the file name
//   @jod.export.columns    the columns, in order (never `version`; a column with "name" in it is marked @jod.name;
//                          never `company_name`, which the export adds beside company_code for those who may see it)
//   @jod.export.order      the columns the rows are sorted by
// A decimal column is money, with @jod.currency naming its currency column, or a plain number marked
// @jod.number (a quantity, a percentage).
//   @jod.export.date       the column the date range filters on, of type Date (leave out if there is none)
//   @jod.export.period     a YYYY-MM column the period range filters on (instead of @jod.export.date)
// The entity's source must be shown to hold one measure only: a view marked `@jod.measure`, or a shared table
// whose `measure` column the entity keeps (srv/measure-source.ts). The order must not use a `@jod.name` column.
// and on a column: `@jod.currency: '<column>'` marks an amount in that currency column, and `@jod.name`
// marks a name, which is left out of the file unless the user's role may see names (scope.ts).
import { randomUUID } from 'node:crypto';
import { open, readdir, unlink, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finished, Readable } from 'node:stream';
import cds from '@sap/cds';
import { accessMode, heldCompanies, roleOf, rolesFor } from './access.ts';
import { recordExport } from './audit.ts';
import { checkRateType, eurState, isEurView, rateType } from './eur-read.ts';
import { csvHead, csvRows, toCsv, toXlsx, type Kind, type Sheet } from './files.ts';
import { formatAmount } from './invoiced.ts';
import { boundMeasure, needsMeasureFilter, unmarkedName } from './measure-source.ts';
import { chosenCompanies, companyNames, namesAllowed, refuse } from './scope.ts';
import { checkDates, liveVersion } from './summary.ts';

/** A CSV file is written to disk a page at a time; a workbook is built in memory, so its limit stays low. */
export const exportLimits = { csv: 500_000, xlsx: 5_000 };
// A file with more rows than a workbook takes is large: building it uses much of the app's spare memory and disk, so
// only one is in hand at a time, from counting to the end of its download. The app runs one instance (mta.yaml).
let largeInHand = false;
export const largeExportInHand = (): boolean => largeInHand;
/** Rows are read this many at a time, so memory does not grow with the file. Tests set it lower. */
export const exportPaging = { rows: 5000 };

// The rows that sort after `row`: equal on the first columns of the order and greater on the next one. No column of
// an export's order can be empty (test/export-paged.test.js holds that).
function after(order: string[], row: any): unknown[] {
  return order.flatMap((name, i) => {
    const same = order.slice(0, i).flatMap((prior) => [{ ref: [prior] }, '=', { val: row[prior] }, 'and']);
    const term = { xpr: [...same, { ref: [name] }, '>', { val: row[name] }] };
    return i ? ['or', term] : [term];
  });
}

// The selected rows in the file's order, a page at a time, each page starting after the last row of the one before.
// The entity's keys end the order, so that no two rows tie and none is skipped or read twice.
async function* pages(db: any, source: string, where: object, columns: string[], order: string[]) {
  const { SELECT } = (cds as any).ql;
  const elements: Record<string, any> = (cds as any).model.definitions[source].elements;
  const total = [...order,
    ...Object.keys(elements).filter((name) => elements[name].key && !order.includes(name) && !(name in where))];
  const selected = [...new Set([...columns, ...total])];
  const size = exportPaging.rows;
  let last: any;
  for (;;) {
    const query = SELECT.from(source).columns(...selected).where(where).orderBy(...total).limit(size);
    if (last) query.where([{ xpr: after(total, last) }]);
    const rows = await db.run(query);
    if (rows.length) yield rows;
    if (rows.length < size) return;
    last = rows.at(-1);
  }
}

// The whole name, so that the start-up sweep can never take another program's file.
const SCRATCH = /^jod-export-[0-9a-f-]{36}\.rows$/;
// Another process may have removed it first; that is what was wanted.
const remove = (path: string) => unlink(path).catch((error: any) => { if (error.code !== 'ENOENT') throw error; });

// A temporary file that has no name once it is open: nothing is left on disk when the request ends, however it ends
// (sent, failed, or the person gone).
async function scratchFile(): Promise<FileHandle> {
  const path = join(tmpdir(), `jod-export-${randomUUID()}.rows`);
  const file = await open(path, 'wx+', 0o600);
  await remove(path);
  return file;
}

// A file still named was left by a process that stopped between creating and removing it: removed at start-up.
export async function sweepExports(): Promise<void> {
  for (const name of await readdir(tmpdir())) {
    if (SCRATCH.test(name)) await remove(join(tmpdir(), name));
  }
}
(cds as any).on('served', () => sweepExports());
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const TYPES = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// The rows are read from the entity's own table, so the entity must be nothing but a plain projection of it:
// a filter, a rename, a calculated column or a join would make the file differ from the screen. Anything
// else, and any setting that is missing or wrong, is refused before a row is read.
function checkEntity(entity: any, entityName: string): string {
  const bad = (why: string) => new Error(`${entityName} cannot be exported: ${why}`);
  const select = entity?.query?.SELECT;
  const source = select?.from?.ref?.length === 1 ? select.from.ref[0] : undefined;
  if (typeof source !== 'string' || !entity['@jod.export.measure']) throw new Error(`${entityName} is not set up for export`);
  for (const clause of ['where', 'having', 'groupBy', 'limit', 'orderBy', 'distinct', 'excluding', 'one']) {
    if (select[clause]) throw bad(`it uses ${clause}`);
  }
  // The rows are read from the table, not through the entity, so a read policy on the entity would not apply.
  // The service's own @requires is checked before the function runs; anything finer is refused.
  for (const key of Object.keys(entity)) {
    if (/^@(restrict|requires|ams|cds\.query\.restrict)/.test(key)) throw bad(`it carries ${key}, which an export cannot enforce`);
  }
  for (const [name, element] of Object.entries<any>(entity.elements ?? {})) {
    for (const key of Object.keys(element)) {
      if (/^@(restrict|requires|ams)/.test(key)) throw bad(`${name} carries ${key}, which an export cannot enforce`);
    }
  }
  for (const column of select.columns ?? []) {
    const plain = column === '*' || (column?.ref?.length === 1 && (column.as ?? column.ref[0]) === column.ref[0]
      && Object.keys(column).every((key) => key === 'ref' || key === 'as'));
    if (!plain) throw bad('it renames or calculates a column');
  }
  // Rows are only this measure's if their source says so (srv/measure-source.ts); refused before anything is read.
  try {
    needsMeasureFilter(entity, boundMeasure(entityName) ?? entity['@jod.export.measure']);
  } catch (error) {
    throw bad((error as Error).message);
  }
  const elements = entity.elements ?? {};
  const known = (name: unknown) => typeof name === 'string' && elements[name] !== undefined;
  const list = (key: string) => {
    const value = entity[`@jod.export.${key}`];
    if (!Array.isArray(value) || !value.length || !value.every(known)) throw bad(`@jod.export.${key} must list columns of the entity`);
    return value as string[];
  };
  const columns = list('columns');
  const order = list('order');
  // A sort key cannot be withheld: the order of the rows would show the order of the names.
  const sortedByName = order.find((name) => elements[name]['@jod.name']);
  if (sortedByName) throw bad(`it sorts by ${sortedByName}, which is marked @jod.name`);
  if (columns.includes('version')) throw bad('the version column is never exported');
  // The export adds the name beside company_code itself; a second column of that name would clash with it.
  if (columns.includes('company_name')) throw bad('leave company_name out of @jod.export.columns: it is added beside company_code');
  for (const key of ['view', 'definition', 'file']) {
    if (typeof entity[`@jod.export.${key}`] !== 'string' || !entity[`@jod.export.${key}`]) throw bad(`@jod.export.${key} is missing`);
  }
  if (!/^[a-z0-9-]+$/.test(entity['@jod.export.file'])) throw bad('@jod.export.file is a lowercase word');
  const date = entity['@jod.export.date'];
  const period = entity['@jod.export.period'];
  // A date range is compared as YYYY-MM-DD bounds, which only a date column answers correctly.
  if (date !== undefined && !(known(date) && elements[date].type === 'cds.Date')) {
    throw bad('@jod.export.date must be a column of type Date');
  }
  if (period !== undefined && !(known(period) && elements[period].type === 'cds.String')) {
    throw bad('@jod.export.period must be a string column');
  }
  if (period !== undefined && elements[period]['@jod.name']) {
    throw bad('@jod.export.period cannot be a name column');
  }
  if (date !== undefined && period !== undefined) throw bad('choose either @jod.export.date or @jod.export.period');
  if (!known('company_code') || !known('version')) throw bad('it needs company_code and version columns');
  // What the OData contract leaves out must not come back through the file, by value or by the order of the rows.
  const hidden = [...columns, ...order, ...(date === undefined ? [] : [date]), ...(period === undefined ? [] : [period])]
    .find((name) => elements[name]['@cds.api.ignore']);
  if (hidden) throw bad(`${hidden} is marked @cds.api.ignore`);
  for (const name of columns) {
    const currency = elements[name]['@jod.currency'];
    const plain = elements[name]['@jod.number'];
    if (plain && currency !== undefined) throw bad(`${name} is marked both @jod.number and @jod.currency`);
    if (currency !== undefined && !(known(currency) && columns.includes(currency))) {
      throw bad(`${name} is an amount whose currency column is not exported`);
    }
    // The currency is a text column of its own: a number, an amount or the amount itself would pass for one.
    if (currency !== undefined && !(currency !== name && elements[currency].type === 'cds.String'
      && elements[currency]['@jod.currency'] === undefined)) {
      throw bad(`${name} has a currency column that is not a currency code`);
    }
    // An amount is only shown with its currency, so the currency is never a name that gets withheld.
    if (currency !== undefined && elements[currency]['@jod.name']) throw bad(`${name} has a currency column marked @jod.name`);
    // A decimal is an amount, shown only with its currency, unless it is marked as a plain number (a quantity,
    // a percentage). Nothing is assumed: an unmarked one is refused.
    if (/^cds\.(Decimal|DecimalFloat|Double)$/.test(elements[name].type) && currency === undefined && !plain) {
      throw bad(`${name} is a decimal without @jod.currency or @jod.number`);
    }
  }
  // A name column nobody marked would go to every viewer, or order the rows for them, so it has to say so.
  const unmarked = unmarkedName(elements, [...columns, ...order, ...(period === undefined ? [] : [period])]);
  if (unmarked) throw bad(`${unmarked} looks like a name but is not marked @jod.name`);
  return source;
}

function checkPeriods(period_from?: unknown, period_to?: unknown): void {
  const hasFrom = period_from !== undefined && period_from !== null && period_from !== '';
  const hasTo = period_to !== undefined && period_to !== null && period_to !== '';
  if (hasFrom !== hasTo) refuse(400, 'Give both periods or neither');
  if ((hasFrom && (typeof period_from !== 'string' || !PERIOD.test(period_from))) ||
    (hasTo && (typeof period_to !== 'string' || !PERIOD.test(period_to)))) {
    refuse(400, 'Periods must use YYYY-MM');
  }
  if (period_from && period_to && (period_from as string) > (period_to as string)) {
    refuse(400, 'The periods are the wrong way round');
  }
}

// Exported rows are sensitive: a browser or proxy must never keep a copy. CAP exposes the HTTP
// response through cds.context during a request; direct service calls without one are a no-op.
export function noStore(): void {
  const res = (cds as any).context?.http?.res;
  if (!res || res.headersSent || typeof res.setHeader !== 'function') return;
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

// Access is read again once the file is built, just before it is recorded and sent: a company, the account or a
// role taken away while the rows were being read refuses the whole export. It is never narrowed instead, as a
// smaller file would pass for the one asked for. Access added in the meantime changes nothing. The drill-down, whose
// actions check themselves, asks the same before it answers.
export async function checkStillAllowed(db: any, user: any, companies: string[],
  refusal = 'Your access changed while the export was being prepared; no file was made'): Promise<void> {
  const held = await heldCompanies(db, user.id);
  let lost = !companies.every((code) => held.includes(code));
  // In table mode the request's roles came from the access table when it arrived, so they are read again too.
  if (accessMode() === 'table' && !user._is_privileged) {
    const now = rolesFor(await roleOf(db, user.id));
    // rolesFor('admin') lists every role there is.
    lost ||= !now.length || rolesFor('admin').some((role) => user.is(role) && !now.includes(role));
  }
  if (lost) refuse(403, refusal);
}

// Inside a $batch there is one answer for all the requests in it: a file has no length or end of its own there.
function refuseInBatch(): void {
  const url = (cds as any).context?.http?.req?.originalUrl ?? '';
  if (/\/\$batch\/?(\?|$)/i.test(url)) refuse(400, 'Ask for an export on its own, not inside a $batch');
}

/** A file of a service's own rows: who may see what is in it is settled by the service that builds them. */
export interface OwnSheet {
  sheet: Sheet; format: 'csv' | 'xlsx'; version: number; file: string;
  held: string[]; // the companies the rows were read for
  filter: Record<string, unknown>;
}

/** A small file a service builds from the rows its screen shows: limited, recorded and sent like any other export. */
export async function exportSheet(db: any, user: any, subject: string, build: () => Promise<OwnSheet>) {
  const res = (cds as any).context?.http?.res;
  refuseInBatch();
  const make = async () => {
    const { sheet, format, version, file, held, filter } = await build();
    if (sheet.rows.length > exportLimits[format]) refuse(422, 'Narrow the companies: too many rows for the file', 'TooManyRows');
    const body = format === 'csv' ? toCsv(sheet) : toXlsx(sheet);
    await checkStillAllowed(db, user, held);
    await recordExport(db, user.id, subject, filter, sheet.rows.length, version);
    return { body, filename: `jod_${file}_v${version}.${format}`, type: TYPES[format] };
  };
  // As for exportRows: in a transaction of its own, so the audit row is committed before the file leaves.
  const made = res ? await (cds as any).tx(make) : await make();
  noStore();
  if (res && !res.headersSent && typeof res.setHeader === 'function') res.setHeader('Content-Length', made.body.length);
  return {
    value: Readable.from([made.body]), $mediaContentType: made.type,
    $mediaContentDispositionFilename: made.filename, $mediaContentDispositionType: 'attachment',
  };
}

/** A service's own reason to make no file. It is asked only once the caller's companies and version are settled. */
export type ExportRefusal = (live: { version: number; published: string[] }) => Promise<void>;

export async function exportRows(db: any, user: any, data: any, entityName: string, service: { name: string },
  refusal?: ExportRefusal) {
  const res = (cds as any).context?.http?.res;
  refuseInBatch();
  const held: Held = {};
  const gone = () => res?.destroyed === true;
  const release = () => {
    if (held.large) largeInHand = held.large = false;
  };
  const make = () => makeExport(db, user, data, entityName, service, held, gone, refusal);
  // CAP commits a request's transaction only after the response has been sent. The export is made in one of its own,
  // so the audit row is committed before the first byte leaves and stays if the download breaks off, and no database
  // connection is held while a large file travels. Outside a request, each statement already commits by itself.
  let made: Awaited<ReturnType<typeof make>>;
  try {
    made = res ? await (cds as any).tx(make) : await make();
  } catch (error) {
    release();
    await held.file?.close(); // refused, failed part-way, or not committed: nothing is handed over
    throw error;
  }
  // The file is read only now that the export is recorded. Whatever becomes of the answer (sent, broken off, or gone
  // before anything was read), the stream is destroyed with it, which closes the file.
  const value = made.workbook ? Readable.from([made.workbook]) : held.file!.createReadStream({ start: 0 });
  if (res) finished(res, () => { value.destroy(); release(); });
  else finished(value, release);
  noStore();
  // With its length stated, a file that arrives short is an error to the browser, never a smaller export.
  if (res && !res.headersSent && typeof res.setHeader === 'function') res.setHeader('Content-Length', made.size);
  return { value, ...made.labels };
}

/** What a request holds while it makes a file; the caller gives it back, however the request ends. */
interface Held {
  file?: FileHandle;
  large?: boolean;
}

async function makeExport(db: any, user: any, data: any, entityName: string, service: { name: string },
  held: Held, gone: () => boolean, refusal?: ExportRefusal) {
  // The rows are read straight from the table, so the only role check is the calling service's own: it may
  // export its own entities and no other's.
  if (entityName.slice(0, entityName.lastIndexOf('.')) !== service?.name) {
    throw new Error(`${entityName} is not an entity of ${service?.name}`);
  }
  const entity = (cds as any).model.definitions[entityName];
  const source = checkEntity(entity, entityName);
  const setting = (key: string): any => entity[`@jod.export.${key}`];
  const measure: string = setting('measure');
  const wanted: string[] = setting('columns');

  const { companies: choice, date_from, date_to, format, expected_version } = data;
  const companies = await chosenCompanies(db, user.id, choice);
  if (format !== 'csv' && format !== 'xlsx') refuse(400, 'format must be csv or xlsx');
  if (!Number.isInteger(expected_version) || Number(expected_version) < 1) {
    refuse(400, 'expected_version is required: the version shown on screen');
  }
  if (date_from && !setting('date') && !setting('period')) refuse(400, 'This view has no date to filter on');
  if (setting('period')) checkPeriods(date_from, date_to);
  else checkDates(date_from, date_to);
  const live = await liveVersion(db, companies, measure);
  if (live.version !== expected_version) {
    refuse(409, 'The data has changed since this view was loaded; refresh and export again', 'VersionChanged');
  }
  await refusal?.(live);

  const { SELECT } = (cds as any).ql;
  const where: Record<string, unknown> = { version: live.version, company_code: { in: live.published } };
  // Version numbers are counted per measure: a table that holds several measures is read for this one only.
  if (needsMeasureFilter(entity, measure)) where.measure = measure;
  // EUR rows: the administrator's rate type only, and only from a version whose EUR figures passed their checks.
  const eurType = isEurView(entityName) ? await rateType(db) : undefined;
  if (eurType) {
    if (!entity.elements?.rate_type) throw new Error(`${entityName} has EUR rows without a rate_type column`);
    checkRateType(data.expected_rate_type, eurType);
    await eurState(db, measure, live.version, eurType);
    where.rate_type = eurType;
  }
  const rangeColumn = setting('period') ?? setting('date');
  if (date_from) where[rangeColumn] = { between: date_from, and: date_to };
  // Counted first, so that too large a selection is refused without reading it.
  const [counted] = await db.run(SELECT.from(SELECT.from(source).where(where)).columns('count(*) as total'));
  const count = Number(counted.total);
  const limit = exportLimits[format as keyof typeof exportLimits];
  if (count > limit) {
    refuse(422, `Narrow the filter: more than ${limit.toLocaleString('en-US')} rows`
      + (format === 'xlsx' ? ' for an Excel file; CSV takes more' : ''), 'TooManyRows');
  }
  const large = count > exportLimits.xlsx;
  if (large) {
    if (largeInHand) refuse(429, 'Another large export is running. Try again in a few minutes.', 'ExportBusy');
    largeInHand = held.large = true;
  }
  // Nothing more is read, and no export is recorded, for a person who is no longer there.
  const stillThere = () => {
    if (gone()) refuse(400, 'The download was cancelled before the file was ready');
  };
  const periodColumn = setting('period');

  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const named = namesAllowed(user);
  const names = await companyNames(db, user, live.load_id);
  const columns: Array<[string, Kind]> = [];
  for (const name of wanted) {
    const element = entity.elements[name];
    if (!element) throw new Error(`${entityName} has no column ${name}`);
    if (element['@jod.name'] && !named) continue;
    // 'amount' is a number cell; only one with a currency is money.
    columns.push([name, element['@jod.currency'] || element['@jod.number'] ? 'amount' : 'text']);
    if (name === 'company_code' && named) columns.push(['company_name', 'text']);
  }
  // What the reader sees is checked again after withholding: no amount without its currency beside it.
  for (const [name, kind] of columns) {
    const currency = entity.elements[name]?.['@jod.currency'];
    if (kind === 'amount' && currency !== undefined && !columns.some(([other]) => other === currency)) {
      throw new Error(`${name} would be exported without its currency column ${currency}`);
    }
  }
  // Every cell is a string: an unknown value is a blank cell, an amount carries its currency's places, and an
  // amount that has a value but no currency stops the export rather than showing a bare number.
  const shown = (value: unknown) => (value == null ? '' : value instanceof Date ? value.toISOString().slice(0, 10) : String(value));
  // A plain decimal's column scale fixes how many places the file shows, so that a database answering `25` and one
  // answering `25.0` write the same cell. A value with more places is never rounded or cut.
  const plainDecimal = (value: unknown, element: any): string => {
    const text = shown(value);
    const scale = Number.isInteger(element?.scale) ? element.scale : 0;
    if (scale <= 0 || !/^-?\d+(?:\.\d+)?$/.test(text)) return text;
    const dot = text.indexOf('.');
    const places = dot === -1 ? 0 : text.length - dot - 1;
    return places < scale ? `${text}${dot === -1 ? '.' : ''}${'0'.repeat(scale - places)}` : text;
  };
  const cellsOf = (row: any) => {
    if (periodColumn && (typeof row[periodColumn] !== 'string' || !PERIOD.test(row[periodColumn]))) {
      throw new Error(`${periodColumn} contains a value that is not YYYY-MM`);
    }
    const cells: Record<string, string> = { company_name: names.get(row.company_code) ?? '' };
    for (const name of wanted) {
      const element = entity.elements[name];
      const currencyColumn = element['@jod.currency'];
      if (!currencyColumn || row[name] == null) {
        const plain = element['@jod.number'] && /^cds\.(Decimal|DecimalFloat|Double)$/.test(element.type);
        cells[name] = plain ? plainDecimal(row[name], element) : shown(row[name]);
      } else if (!/^[A-Z]{3,5}$/.test(String(row[currencyColumn] ?? ''))) {
        // Before anything is written: a value that is no currency code would be rounded and shown as money.
        throw new Error(`${name} has a value but no currency code on a row of ${entityName}`);
      } else {
        cells[name] = formatAmount(String(row[name]), row[currencyColumn], decimals);
      }
    }
    return cells;
  };
  const about: Sheet['about'] = [
    ['product', 'Jones One Dashboard'],
    ['view', setting('view')],
    ['definition', setting('definition')],
    ['data_version', String(live.version)],
    ['companies', live.published.join(' ')],
    ['companies_not_published', live.missing.join(' ') || 'none'],
    [setting('period') ? 'periods' : setting('date') ? `${setting('date')}s` : 'dates', date_from ? `${date_from} to ${date_to}` : 'all'],
    ['company_names', named ? 'shown' : 'withheld'],
    ['exported_at', new Date().toISOString()],
    ['exported_by', user.id],
    ['row_count', String(count)],
    ['status', 'unaudited management information'],
  ];
  if (eurType) {
    // A row is a line, or a stored group that says how many of its lines have no rate.
    const grouped = Boolean(entity.elements.lines_without_rate);
    const [open] = await db.run(SELECT.from(SELECT.from(source).where(grouped ? where : { ...where, amount_eur: null }))
      .columns(grouped ? 'sum(lines_without_rate) as total' : 'count(*) as total'));
    about.push(['rate_type', eurType], ['date_rule', setting('date_rule')], ['lines_without_rate', String(Number(open.total ?? 0))]);
  }

  // A CSV file is written to disk page by page. A workbook is zipped as a whole, so its rows are kept until the end.
  // The caller closes the file.
  const file = format === 'csv' ? await scratchFile() : undefined;
  held.file = file;
  await file?.writeFile(csvHead({ columns, about }));
  const kept: Sheet['rows'] = [];
  let written = 0;
  for await (const page of pages(db, source, where, [...wanted, 'company_code'], setting('order'))) {
    stillThere();
    const rows = page.map(cellsOf);
    if (file) await file.writeFile(csvRows(columns, rows));
    else kept.push(...rows);
    written += rows.length;
  }
  // The file holds exactly the rows counted, or there is no file.
  if (written !== count) throw new Error(`${entityName}: ${written} rows written of ${count} counted`);
  const workbook = file ? undefined : toXlsx({ columns, about, rows: kept });
  const size = file ? (await file.stat()).size : workbook!.length;
  // The rows all come from one version. A large file takes long enough for a newer one to be published meanwhile.
  if (large && (await liveVersion(db, companies, measure)).version !== live.version) {
    refuse(409, 'The data changed while the file was being made; refresh and export again', 'VersionChanged');
  }
  await checkStillAllowed(db, user, companies);
  // The type is one setting for all reports: a change while the file was made means the file is not handed over.
  if (eurType) checkRateType(eurType, await rateType(db));
  stillThere();
  // If this fails, the request fails and no file is sent.
  // The full name: two services may each have an entity called Rows.
  await recordExport(db, user.id, entityName,
    { companies: live.published.join(','), date_from: date_from ?? '', date_to: date_to ?? '', format },
    written, live.version);
  return {
    size,
    workbook,
    labels: {
      $mediaContentType: TYPES[format as keyof typeof TYPES],
      $mediaContentDispositionFilename: `jod_${setting('file')}_v${live.version}.${format}`,
      $mediaContentDispositionType: 'attachment',
    },
  };
}
