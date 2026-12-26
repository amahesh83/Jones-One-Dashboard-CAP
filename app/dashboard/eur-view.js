// The words for the group currency EUR view: the label, the date rule of each report and the states of
// docs/measures/group-currency.md. Pure text: nothing is converted or added here, amounts arrive already
// formatted. Used by the shared EUR parts, the report pages and the area dashboards that have a server EUR view.

export const EUR_RATE_TYPES = Object.freeze(['EURX', 'M', 'P']);

export const EUR_TOOLTIP = 'Group currency EUR. Companies with books in EUR show their books amount. Other companies are converted '
  + 'from the document currency with SAP\'s exchange rates. The rate type is set by an administrator.';
export const EUR_SUM_NOTE = 'Simple sum of the companies. Trade between group companies is not removed.';
export const EUR_NOT_AVAILABLE = 'EUR is available after the next load';
export const EUR_HELD_BACK = 'EUR is held back: a check failed';
export const EUR_NO_AMOUNTS = 'No amounts in this report';
// The reports whose figures are counts or days only: in Group EUR they keep the choice on and say there are no
// amounts, never a fake zero, a rate or an amount in another currency.
export const EUR_NO_AMOUNT_REPORTS = Object.freeze(['invoice-timing', 'po-counts', 'supplier-po-counts']);
export const EUR_NO_LINE_RATE = 'No EUR rate';

const TRANSLATION = 'translation date';
const ORDER = 'order date';
const KEY_DATE = 'rate at key date';
const PERIOD_END = 'rate at period end';

// The rate date never moves a line: months and date filters keep the posting date.
const DATE_RULES = Object.freeze({
  invoiced: TRANSLATION,
  intercompany: TRANSLATION,
  'invoiced-by-company': TRANSLATION,
  'supplier-classes': TRANSLATION,
  'fiscal-trend': TRANSLATION,
  'incomplete-origin': TRANSLATION,
  paid: TRANSLATION,
  received: 'posting date',
  committed: ORDER,
  allocation: ORDER,
  people: ORDER,
  lifecycle: ORDER,
  'open-commitment': KEY_DATE,
  'commitment-ageing': KEY_DATE,
  'payables-ageing': KEY_DATE,
  'down-payment-summary': PERIOD_END,
  'dpc-chain-list': PERIOD_END,
});

export const eurDateText = (reportId) => DATE_RULES[reportId] ?? null;

const lineCount = (lines) => `${lines} ${String(lines) === '1' ? 'line' : 'lines'}`;

// null when the answer does not say enough: a screen then gives its reason, never another currency as EUR.
export function eurLabel({ reportId, rateType, usedTypes = [], postingDateLines = 0 } = {}) {
  const dateText = eurDateText(reportId);
  if (!dateText || !EUR_RATE_TYPES.includes(rateType)) return null;
  const taken = usedTypes
    .filter((used) => used.rateType !== rateType && used.currencies?.length)
    .map((used) => `taken from ${used.rateType} for ${used.currencies.join(', ')}`);
  return [
    'EUR',
    `rate type ${rateType}${taken.length ? ` (${taken.join('; ')})` : ''}`,
    dateText,
    // Only accounting documents have a translation date that can be absent.
    dateText === TRANSLATION && postingDateLines > 0 ? `posting date for ${lineCount(postingDateLines)}` : null,
  ].filter(Boolean).join(', ');
}

// The rate of one line, for the line detail.
export function eurLineRateText({ rateType, usedType = rateType, currency, fromEur = false } = {}) {
  if (currency === 'EUR') return 'already EUR';
  return [
    rateType,
    usedType !== rateType ? `taken from ${usedType}` : null,
    fromEur ? `rate from EUR to ${currency}` : null,
  ].filter(Boolean).join(', ');
}

// A total with missing lines. `converted` and each `amount` are formatted money text from the caller;
// without `converted`, no line could be converted. The converted part is never called a total.
export function eurIncompleteText({ rateType, converted = null, notConverted = [] } = {}) {
  if (!notConverted.length) return null;
  const rest = notConverted.map((item) => `${item.amount} (${lineCount(item.lines)})`).join(', ');
  return converted === null
    ? `No EUR amount: no ${rateType} rate. Not converted: ${rest}`
    : `${converted} converted. Not converted: ${rest}, no ${rateType} rate for this date`;
}

export const eurRateTypeChanged = (rateType) => `The EUR rate type was changed to ${rateType}. Figures were refreshed.`;
