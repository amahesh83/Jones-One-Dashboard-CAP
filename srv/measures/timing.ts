// The most invoice rows (pairs plus ambiguous invoices) one Timing build takes. FY2025 on QAS has 373,185 (53,705 ambiguous), so 1,000,000
// leaves room for about 2.7 times that. A bound is kept so a runaway source cannot fill the memory of the build.
export const MAX_INVOICE_ROWS = 1_000_000;
const DAY_MILLISECONDS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMPTY_SAP_DATE = '00000000';

export const INVOICE_TIMING_DEFINITION =
  'Days from an unambiguous goods-receipt posting date to invoice posting date; negative lags are kept as exceptions, while ambiguous multi-receipt invoices are unscored and counted.';

export interface TimingSettings {
  metric_revision: 'timing-v1';
  overdue_tolerance_days: number;
}

export interface InvoiceTimingResult {
  metric_revision: 'invoice-timing-v1';
  definition: string;
  status: 'available' | 'no_data';
  measured: number;
  unknown: number;
  ambiguous_invoices: number;
  median_days: string | null;
  exception_count: number;
  earliest_exception_days: number | null;
  latest_exception_days: number | null;
}

function reject(message: string): never {
  throw new Error(`Timing input rejected: ${message}`);
}

function dateDay(value: unknown): number | null {
  if (value === null || value === EMPTY_SAP_DATE) return null;
  if (typeof value !== 'string') return reject('posting date required');
  const match = ISO_DATE.exec(value);
  if (!match || match[1] === '0000') return reject('valid ISO posting date required');
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isSafeInteger(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    return reject('valid ISO posting date required');
  }
  return timestamp / DAY_MILLISECONDS;
}

function validTolerance(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 30;
}

export function parseTimingSettings(raw: string): TimingSettings {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) return reject('settings invalid');
  let settings: unknown;
  try {
    settings = JSON.parse(raw);
  } catch {
    return reject('settings invalid');
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return reject('settings invalid');
  const record = settings as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'metric_revision,overdue_tolerance_days' ||
    record.metric_revision !== 'timing-v1' || !validTolerance(record.overdue_tolerance_days)) {
    return reject('settings invalid');
  }
  return { metric_revision: 'timing-v1', overdue_tolerance_days: record.overdue_tolerance_days };
}

export function isOverdue(deliveryDate: string, today: string, toleranceDays: number): boolean | null {
  if (!validTolerance(toleranceDays)) return reject('whole-day tolerance must be between 0 and 30');
  const deliveryDay = dateDay(deliveryDate);
  const todayDay = dateDay(today);
  if (deliveryDay === null || todayDay === null) return null;
  return todayDay - deliveryDay > toleranceDays;
}

export function invoiceLag(receivedDate: string | null, invoiceDate: string | null): { days: number | null; exception: boolean } {
  const receivedDay = dateDay(receivedDate);
  const invoiceDay = dateDay(invoiceDate);
  if (receivedDay === null || invoiceDay === null) return { days: null, exception: false };
  const days = invoiceDay - receivedDay;
  return { days, exception: days < 0 };
}

function medianDays(sorted: number[]): string | null {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return String(sorted[middle]);
  const sum = sorted[middle - 1] + sorted[middle];
  if (sum % 2 === 0) return String(sum / 2);
  return `${sum < 0 ? '-' : ''}${Math.floor(Math.abs(sum) / 2)}.5`;
}

export function calculateInvoiceTiming(pairs: Iterable<unknown>, ambiguousInvoices: unknown): InvoiceTimingResult {
  if (!pairs || typeof (pairs as Iterable<unknown>)[Symbol.iterator] !== 'function') {
    return reject('invoice timing pairs required');
  }
  if (typeof ambiguousInvoices !== 'number' || !Number.isInteger(ambiguousInvoices) ||
    ambiguousInvoices < 0 || ambiguousInvoices > MAX_INVOICE_ROWS) {
    return reject('ambiguous invoice count must be a whole number within the row limit');
  }
  const lags: number[] = [];
  let unknown = 0;
  let seen = 0;
  for (const pair of pairs) {
    seen += 1;
    if (seen + ambiguousInvoices > MAX_INVOICE_ROWS) return reject('invoice timing row limit exceeded');
    if (!Array.isArray(pair) || pair.length !== 2) return reject('invoice timing pair must have two dates');
    const [received, invoiced] = pair as [unknown, unknown];
    const receivedDay = dateDay(received);
    const invoicedDay = dateDay(invoiced);
    if (receivedDay === null || invoicedDay === null) {
      unknown += 1;
      continue;
    }
    lags.push(invoicedDay - receivedDay);
  }
  lags.sort((left, right) => left - right);
  const exceptions = lags.filter((lag) => lag < 0);
  return {
    metric_revision: 'invoice-timing-v1',
    definition: INVOICE_TIMING_DEFINITION,
    status: lags.length > 0 ? 'available' : 'no_data',
    measured: lags.length,
    unknown,
    ambiguous_invoices: ambiguousInvoices,
    median_days: medianDays(lags),
    exception_count: exceptions.length,
    earliest_exception_days: exceptions.length ? exceptions[0] : null,
    latest_exception_days: exceptions.length ? exceptions[exceptions.length - 1] : null,
  };
}
