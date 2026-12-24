// Pure exact financial formatter for the Jones One screens and settings preview.
//
// No React, no DOM and no browser globals, so Node tests and every report lane
// can import this module directly. Values enter as signed canonical decimal
// strings with an explicit role, scale and ISO currency; money is parsed with
// BigInt and string operations only (never Number, parseFloat or binary
// rounding). Rounding is decimal half away from zero, display only. The
// unrounded source value, exact text and any non-zero residual stay available
// for tooltips, accessible names, detail rows and exports.
//
// Public API (stable for the integration and report lanes):
//   formatNumber(value, options) -> result object (see below)
//   formatAmount / formatCount / formatRatio / formatPercentage /
//   formatPercentagePoints / formatIdentifier(value, options)
//   parseExactDecimal(value, { scale }) -> { negative, magnitude, scale } | null
//   roundDecimalString(value, decimalPlaces) -> string | null
//   compareExactDecimal(left, right) -> -1 | 0 | 1 | null
//   compareExactValues(left, right) -> -1 | 0 | 1 (missing/invalid last)
//   sortByExact(rows, selector, direction) -> new stable sorted array
//   currencyDecimals(iso) -> integer ISO decimal places (BHD 3, JPY 0, else 2)
//
// `options` accepted by formatNumber:
//   role: 'amount' | 'quantity' | 'rate' | 'ratio' | 'percentage' |
//         'percentagePoints' | 'count' | 'identifier' | 'fiscalYear' |
//         'companyKey' (default 'amount')
//   iso / currency: ISO 4217 code (never inferred from a number)
//   basis, company: echoed metadata only; never changes the number
//   scale: optional minimum source scale annotation
//   grouping: 'comma' | 'point' | 'space' | 'indian' | 'none'
//   group: false is an alias for grouping 'none'
//   decimalPlaces / precision: 0 | 1 | 2 | 3 | 4 | 6 | 'original' | 'currency'
//   display / displayMode: 'exact' | 'compact' | 'automatic'
//   currencyDisplay: 'iso-before' | 'iso-after' | 'symbol' | 'plain'
//   negativeStyle: 'accounting' (parentheses) | 'minus'
//   signDisplay: 'auto' | 'always' (plus sign on positive values)
//   percentDigits: 0 | 1 | 2 | 3 (or precision for percent roles)
//   compactDigits: 0..6 (compact fractional digits; defaults to the chosen dp)
//   mixed: true, or context: 'mixed', or metadata: { role: 'mixed' } keeps ISO
//     visible in mixed-currency views: symbol and plain requests fall back to
//     iso-before (iso-after stays after); no symbol is guessed without an ISO.
//   Role defaults: amount (2 dp, currency label, accounting negatives);
//     quantity (2 dp, no currency label, minus negatives, compact allowed);
//     rate (original source precision unless precision/decimalPlaces is given,
//     no currency label, minus negatives, exact only); ratio (value x 100 with
//     percentDigits and '%'); percentage (as returned with '%');
//     percentagePoints (as returned with ' pp'); count (whole integer only);
//     identifier/fiscalYear/companyKey (verbatim text, never grouped).
//
// Result fields on success: { ok: true, status: 'ok' | 'zero', role, text,
//   accessibleText, fullText, exactText, sourceValue, unrounded, precision,
//   displayPrecision, grouping, displayMode, compactApplied, compactSuffix,
//   negative, sourceNegative, isZero, roundedToZero, residualNonZero, iso,
//   basis, company, sourceScale, reason: null }.
//   text is the displayed value, rounded once to the chosen precision (or
//   compact). fullText and exactText are the exact unrounded source value at
//   its original scale for tooltips and detail; sourceValue/unrounded keep the
//   input string verbatim. accessibleText is text, plus " (exact <value>)"
//   whenever display rounding or compacting changed the value.
// Null, blank and invalid inputs return { ok: false, status: 'null' | 'blank' |
//   'invalid', text: null, reason, ...metadata } so they never render as zero.

export const GROUPING_STYLES = Object.freeze(['comma', 'point', 'space', 'indian', 'none']);
export const DECIMAL_PLACE_OPTIONS = Object.freeze([0, 1, 2, 3, 4, 6]);
export const PERCENT_DIGIT_OPTIONS = Object.freeze([0, 1, 2, 3]);
export const DISPLAY_MODES = Object.freeze(['exact', 'compact', 'automatic']);
export const CURRENCY_DISPLAYS = Object.freeze(['iso-before', 'iso-after', 'symbol']);
export const NEGATIVE_STYLES = Object.freeze(['accounting', 'minus']);
export const SIGN_DISPLAYS = Object.freeze(['auto', 'always']);
export const TEXT_ROLES = Object.freeze(['identifier', 'fiscalYear', 'companyKey']);
export const NUMBER_ROLES = Object.freeze([
  'amount', 'quantity', 'rate', 'ratio', 'percentage', 'percentagePoints',
  'count', 'identifier', 'fiscalYear', 'companyKey',
]);

export const CURRENCY_DECIMALS = Object.freeze({
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4,
  CLP: 0, ISK: 0, JPY: 0, KRW: 0, VND: 0,
});

// Unambiguous symbols only; symbols are never guessed for other currencies.
export const CURRENCY_SYMBOLS = Object.freeze({
  USD: 'US$', EUR: '€', GBP: '£', JPY: '¥', INR: '₹',
});

export const NUMBER_FORMAT_DEFAULTS = Object.freeze({
  grouping: 'comma',
  decimalPlaces: 2,
  display: 'exact',
  currencyDisplay: 'iso-before',
  negativeStyle: 'accounting',
  percentDigits: 2,
});

// The format the reader saved, for screens that format a figure without being
// handed it. formatNumber never reads it; the screen layers pass it in.
let savedFormat = NUMBER_FORMAT_DEFAULTS;
export function setSavedNumberFormat(preferences) {
  savedFormat = preferences && typeof preferences === 'object' ? preferences : NUMBER_FORMAT_DEFAULTS;
}
export function savedNumberFormat() {
  return savedFormat;
}

// Automatic display switches to compact at one million whole units.
export const AUTOMATIC_COMPACT_THRESHOLD = 1000000n;

const DECIMAL_PATTERN = /^(-?)(?:(\d+)(?:\.(\d+))?|\.(\d+))$/;
const GROUP_SEPARATORS = Object.freeze({
  comma: { group: ',', decimal: '.' },
  point: { group: '.', decimal: ',' },
  space: { group: '\u00A0', decimal: ',' },
  indian: { group: ',', decimal: '.' },
  none: { group: '', decimal: '.' },
});

function normalizeIso(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

export function currencyDecimals(iso) {
  const code = normalizeIso(iso);
  return code && Object.hasOwn(CURRENCY_DECIMALS, code) ? CURRENCY_DECIMALS[code] : 2;
}

// Parse a canonical signed decimal string into an absolute BigInt magnitude and
// scale. Accepts a leading-dot fraction (".1715") used by ratio examples; rejects
// JS numbers, grouping, exponents, blanks and malformed values so none becomes 0.
export function parseExactDecimal(value, options = {}) {
  if (typeof value !== 'string') return null;
  const match = DECIMAL_PATTERN.exec(value);
  if (!match) return null;
  const fraction = match[3] ?? match[4] ?? '';
  let magnitude = BigInt(`${match[2] ?? '0'}${fraction}`);
  let scale = fraction.length;
  const explicitScale = options && options.scale;
  if (Number.isInteger(explicitScale) && explicitScale > scale) {
    magnitude *= 10n ** BigInt(explicitScale - scale);
    scale = explicitScale;
  }
  return { negative: match[1] === '-' && magnitude !== 0n, magnitude, scale };
}

function parseComparable(value) {
  if (typeof value === 'bigint') {
    const negative = value < 0n;
    return { negative, magnitude: negative ? -value : value, scale: 0 };
  }
  return parseExactDecimal(value);
}

function roundMagnitude(magnitude, fromScale, toScale) {
  if (toScale >= fromScale) {
    return { magnitude: magnitude * 10n ** BigInt(toScale - fromScale), residual: false };
  }
  const divisor = 10n ** BigInt(fromScale - toScale);
  const quotient = magnitude / divisor;
  const remainder = magnitude % divisor;
  // Half away from zero: the sign is applied outside, so magnitude rounds up.
  return { magnitude: quotient + (remainder * 2n >= divisor ? 1n : 0n), residual: remainder !== 0n };
}

function scaledDigits(magnitude, scale) {
  const digits = magnitude.toString();
  if (scale === 0) return { whole: digits, fraction: '' };
  const padded = digits.padStart(scale + 1, '0');
  return { whole: padded.slice(0, padded.length - scale), fraction: padded.slice(padded.length - scale) };
}

function groupWhole(whole, style) {
  const separators = GROUP_SEPARATORS[style] ?? GROUP_SEPARATORS.comma;
  if (style === 'none' || whole.length <= 3) return whole;
  if (style === 'indian') {
    const tail = whole.slice(-3);
    const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, separators.group);
    return `${rest}${separators.group}${tail}`;
  }
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, separators.group);
}

function numericCore(magnitude, scale, style) {
  const { whole, fraction } = scaledDigits(magnitude, scale);
  const separators = GROUP_SEPARATORS[style] ?? GROUP_SEPARATORS.comma;
  const grouped = groupWhole(whole, style);
  return fraction ? `${grouped}${separators.decimal}${fraction}` : grouped;
}

// Compact mantissas are never thousands-grouped (for example 1000.00B, not
// 1,000.00B); the chosen style's decimal separator is still applied.
function compactCore(magnitude, scale, style) {
  const { whole, fraction } = scaledDigits(magnitude, scale);
  const separators = GROUP_SEPARATORS[style] ?? GROUP_SEPARATORS.comma;
  return fraction ? `${whole}${separators.decimal}${fraction}` : whole;
}

function composeDisplay(coreWithUnit, {
  negative, showPlus, negativeStyle, currencyMode, iso, symbol,
}) {
  if (negative && negativeStyle === 'accounting') {
    if (currencyMode === 'iso-before' && iso) return `${iso} (${coreWithUnit})`;
    if (currencyMode === 'iso-after' && iso) return `(${coreWithUnit}) ${iso}`;
    if (currencyMode === 'symbol' && symbol) return `(${symbol}${coreWithUnit})`;
    return `(${coreWithUnit})`;
  }
  const sign = negative ? '-' : showPlus ? '+' : '';
  if (currencyMode === 'iso-before' && iso) return `${sign}${iso} ${coreWithUnit}`;
  if (currencyMode === 'iso-after' && iso) return `${sign}${coreWithUnit} ${iso}`;
  if (currencyMode === 'symbol' && symbol) return `${sign}${symbol}${coreWithUnit}`;
  return `${sign}${coreWithUnit}`;
}

function normalizeGroupingOption(options) {
  if (options.group === false) return 'none';
  const value = options.grouping;
  if (typeof value === 'string') {
    if (value === 'off' || value === 'false') return 'none';
    if (GROUPING_STYLES.includes(value)) return value;
  }
  if (options.group === true) return 'comma';
  return NUMBER_FORMAT_DEFAULTS.grouping;
}

function normalizeDecimalPlaces(value, fallback) {
  if (value === 'original' || value === 'currency') return value;
  let candidate = value;
  if (typeof candidate === 'string' && /^\d+$/.test(candidate)) candidate = Number(candidate);
  if (Number.isInteger(candidate) && DECIMAL_PLACE_OPTIONS.includes(candidate)) return candidate;
  return fallback;
}

function normalizePercentDigits(value, fallback) {
  let candidate = value;
  if (typeof candidate === 'string' && /^\d+$/.test(candidate)) candidate = Number(candidate);
  if (Number.isInteger(candidate) && PERCENT_DIGIT_OPTIONS.includes(candidate)) return candidate;
  return fallback;
}

function normalizeDisplayMode(value, fallback) {
  return DISPLAY_MODES.includes(value) ? value : fallback;
}

function normalizeNegativeStyle(value, fallback) {
  return NEGATIVE_STYLES.includes(value) ? value : fallback;
}

function normalizeCurrencyDisplay(value, fallback) {
  if (value === 'plain' || value === 'none') return 'plain';
  return CURRENCY_DISPLAYS.includes(value) ? value : fallback;
}

function isMixedContext(source) {
  if (source.mixed === true || source.context === 'mixed' || source.view === 'mixed') return true;
  const metadata = source.metadata && typeof source.metadata === 'object' ? source.metadata
    : source.meta && typeof source.meta === 'object' ? source.meta : null;
  return Boolean(metadata && (metadata.role === 'mixed' || metadata.context === 'mixed'));
}

function resolveCurrencyDisplay(requested, iso, mixed) {
  const display = normalizeCurrencyDisplay(requested, NUMBER_FORMAT_DEFAULTS.currencyDisplay);
  if (!iso) return { mode: 'plain', symbol: null };
  if (mixed) {
    // Mixed-currency contexts never hide the ISO code: symbol and plain
    // requests fall back to iso-before (iso-after stays after).
    return { mode: display === 'iso-after' ? 'iso-after' : 'iso-before', symbol: null };
  }
  if (display === 'plain') return { mode: 'plain', symbol: null };
  if (display === 'symbol') {
    if (Object.hasOwn(CURRENCY_SYMBOLS, iso)) {
      return { mode: 'symbol', symbol: CURRENCY_SYMBOLS[iso] };
    }
    return { mode: 'iso-before', symbol: null };
  }
  return { mode: display, symbol: null };
}

function resolvePercentScale(option, originalScale, fallback) {
  if (option === 'original') return originalScale;
  return normalizePercentDigits(option, fallback);
}

function resolveCompactDigits(options, targetScale) {
  const direct = options.compactDigits;
  if (Number.isInteger(direct) && direct >= 0 && direct <= 6) return direct;
  if (Number.isInteger(targetScale) && targetScale >= 0 && targetScale <= 6) return targetScale;
  return NUMBER_FORMAT_DEFAULTS.decimalPlaces;
}

function computeCompact(parsed, compactDigits) {
  const { magnitude, scale } = parsed;
  if (magnitude < 1000n * 10n ** BigInt(scale)) return null;
  let tier = 0;
  for (const candidate of [3, 6, 9]) {
    if (magnitude >= 10n ** BigInt(scale + candidate)) tier = candidate;
  }
  if (tier === 0) return null;
  const compactScale = 10n ** BigInt(compactDigits);
  const compute = (tierExp) => {
    const denominator = 10n ** BigInt(scale + tierExp);
    const numerator = magnitude * compactScale;
    const quotient = numerator / denominator;
    const remainder = numerator % denominator;
    return { rounded: quotient + (remainder * 2n >= denominator ? 1n : 0n), remainder };
  };
  let result = compute(tier);
  while (tier < 9 && result.rounded >= 1000n * compactScale) {
    tier += 3;
    result = compute(tier);
  }
  const suffix = tier === 3 ? 'K' : tier === 6 ? 'M' : 'B';
  // Exactness: rounded compact value * 10^tier compared with the source at scale.
  const exponent = scale + tier - compactDigits;
  let exact = false;
  if (exponent >= 0) {
    exact = magnitude === result.rounded * 10n ** BigInt(exponent);
  } else {
    const factor = 10n ** BigInt(-exponent);
    exact = result.rounded % factor === 0n && magnitude === result.rounded / factor;
  }
  return { tier, compactDigits, rounded: result.rounded, suffix, residualNonZero: !exact };
}

function failure(status, reason, value, meta) {
  return {
    ok: false,
    status,
    text: null,
    accessibleText: null,
    fullText: null,
    exactText: null,
    sourceValue: typeof value === 'string' ? value : null,
    unrounded: typeof value === 'string' ? value : null,
    reason,
    role: meta.role,
    basis: meta.basis,
    company: meta.company,
    iso: meta.iso,
    isZero: false,
    residualNonZero: false,
    compactApplied: false,
    compactSuffix: null,
    negative: false,
    sourceNegative: false,
    roundedToZero: false,
  };
}

function formatTextRole(value, role, meta) {
  if (value === null || value === undefined) {
    return failure('null', 'No value was returned for this figure.', value, meta);
  }
  if (typeof value === 'string' && value.trim() === '') {
    return failure('blank', 'The figure is blank.', value, meta);
  }
  if (typeof value !== 'string') {
    return failure('invalid', 'Identifiers, fiscal years and company keys must be text.', value, meta);
  }
  return {
    ok: true,
    status: 'ok',
    text: value,
    accessibleText: value,
    fullText: value,
    exactText: value,
    sourceValue: value,
    unrounded: value,
    reason: null,
    role,
    basis: meta.basis,
    company: meta.company,
    iso: meta.iso,
    isZero: false,
    residualNonZero: false,
    compactApplied: false,
    compactSuffix: null,
    negative: false,
    sourceNegative: false,
    roundedToZero: false,
    precision: null,
    displayPrecision: null,
    grouping: 'none',
    displayMode: 'exact',
    sourceScale: null,
  };
}

// Options type/signature as documented at the top of this file.
export function formatNumber(value, options = {}) {
  const source = options && typeof options === 'object' ? options : {};
  const role = source.role === undefined ? 'amount' : (NUMBER_ROLES.includes(source.role) ? source.role : null);
  const meta = {
    role,
    basis: typeof source.basis === 'string' ? source.basis : null,
    company: typeof source.company === 'string' ? source.company : null,
    iso: normalizeIso(source.iso ?? source.currency),
  };
  if (!role) return failure('invalid', 'Unknown number role.', value, meta);
  if (TEXT_ROLES.includes(role)) return formatTextRole(value, role, meta);
  if (value === null || value === undefined) {
    return failure('null', 'No value was returned for this figure.', value, meta);
  }
  if (typeof value === 'string' && value.trim() === '') {
    return failure('blank', 'The figure is blank.', value, meta);
  }
  if (typeof value !== 'string') {
    return failure('invalid', 'The figure must be an exact decimal string.', value, meta);
  }
  const parsed = parseExactDecimal(value, { scale: source.scale });
  if (!parsed) return failure('invalid', 'The figure is not a valid exact decimal value.', value, meta);

  const iso = meta.iso;
  const grouping = normalizeGroupingOption(source);
  const mixed = isMixedContext(source);
  const currency = resolveCurrencyDisplay(source.currencyDisplay, iso, mixed);
  const currencyMode = role === 'amount' ? currency.mode : 'plain';
  const symbol = role === 'amount' ? currency.symbol : null;
  // Parentheses are a monetary-amount style; percentages, points, counts and
  // quantities keep an explicit minus sign even when given shared preferences.
  const negativeStyle = role === 'amount'
    ? normalizeNegativeStyle(source.negativeStyle, 'accounting')
    : 'minus';
  const signDisplay = SIGN_DISPLAYS.includes(source.signDisplay) ? source.signDisplay : 'auto';
  const requestedDisplay = normalizeDisplayMode(source.display ?? source.displayMode, 'exact');

  let workMagnitude = parsed.magnitude;
  let workScale = parsed.scale;
  let targetScale;
  let inputUnit = '';
  let originalScale;

  if (role === 'count') {
    if (workScale > 0 && workMagnitude % 10n ** BigInt(workScale) !== 0n) {
      return failure('invalid', 'A count must be a whole number.', value, meta);
    }
    if (workScale > 0) workMagnitude /= 10n ** BigInt(workScale);
    workScale = 0;
    targetScale = 0;
    originalScale = 0;
  } else if (role === 'ratio') {
    workMagnitude = parsed.magnitude * 100n;
    inputUnit = '%';
    originalScale = Math.max(0, parsed.scale - 2);
    targetScale = resolvePercentScale(
      source.percentDigits ?? source.precision,
      originalScale,
      NUMBER_FORMAT_DEFAULTS.percentDigits,
    );
  } else if (role === 'percentage' || role === 'percentagePoints') {
    inputUnit = role === 'percentage' ? '%' : ' pp';
    originalScale = parsed.scale;
    targetScale = resolvePercentScale(
      source.percentDigits ?? source.precision,
      originalScale,
      NUMBER_FORMAT_DEFAULTS.percentDigits,
    );
  } else {
    const fallbackPrecision = role === 'rate' ? 'original' : NUMBER_FORMAT_DEFAULTS.decimalPlaces;
    const precisionOption = normalizeDecimalPlaces(
      source.precision ?? source.decimalPlaces,
      fallbackPrecision,
    );
    targetScale = precisionOption === 'original'
      ? parsed.scale
      : precisionOption === 'currency'
        ? currencyDecimals(iso)
        : precisionOption;
    originalScale = parsed.scale;
  }

  const rounded = roundMagnitude(workMagnitude, workScale, targetScale);
  const displayNegative = parsed.negative && rounded.magnitude !== 0n;
  const showPlus = signDisplay === 'always' && !displayNegative && rounded.magnitude !== 0n;
  const core = numericCore(rounded.magnitude, targetScale, grouping);
  const exactDisplay = composeDisplay(`${core}${inputUnit}`, {
    negative: displayNegative,
    showPlus,
    negativeStyle,
    currencyMode,
    iso,
    symbol,
  });

  const compactEligible = (role === 'amount' || role === 'quantity') && requestedDisplay !== 'exact';
  const autoThreshold = AUTOMATIC_COMPACT_THRESHOLD * 10n ** BigInt(parsed.scale);
  const compactWanted = requestedDisplay === 'compact'
    || (requestedDisplay === 'automatic' && parsed.magnitude >= autoThreshold);
  let compact = null;
  if (compactEligible && compactWanted) {
    compact = computeCompact(parsed, resolveCompactDigits(source, targetScale));
  }

  let text = exactDisplay;
  let compactSuffix = null;
  let compactDisplay = null;
  let residualNonZero = rounded.residual;
  let chosenNegative = displayNegative;
  if (compact) {
    compactSuffix = compact.suffix;
    const compactNegative = parsed.negative && compact.rounded !== 0n;
    const compactDigitsText = compactCore(compact.rounded, compact.compactDigits, grouping);
    compactDisplay = composeDisplay(`${compactDigitsText}${compact.suffix}`, {
      negative: compactNegative,
      showPlus: signDisplay === 'always' && !compactNegative && compact.rounded !== 0n,
      negativeStyle,
      currencyMode,
      iso,
      symbol,
    });
    text = compactDisplay;
    residualNonZero = compact.residualNonZero;
    chosenNegative = compactNegative;
  }

  const originalRounded = roundMagnitude(workMagnitude, workScale, originalScale);
  const originalNegative = parsed.negative && originalRounded.magnitude !== 0n;
  const originalCore = numericCore(originalRounded.magnitude, originalScale, grouping);
  const originalText = composeDisplay(`${originalCore}${inputUnit}`, {
    negative: originalNegative,
    showPlus: signDisplay === 'always' && !originalNegative && originalRounded.magnitude !== 0n,
    negativeStyle,
    currencyMode,
    iso,
    symbol,
  });
  // Accessible exact text always uses an explicit minus sign so a negative
  // rounded zero such as 0.004 never becomes ambiguous parentheses inside text.
  const originalPlainText = composeDisplay(`${originalCore}${inputUnit}`, {
    negative: originalNegative,
    showPlus: false,
    negativeStyle: 'minus',
    currencyMode,
    iso,
    symbol,
  });

  const needsExact = compact !== null || residualNonZero;
  const accessibleText = needsExact ? `${text} (exact ${originalPlainText})` : text;
  const isZero = parsed.magnitude === 0n;

  return {
    ok: true,
    status: isZero ? 'zero' : 'ok',
    text,
    accessibleText,
    fullText: originalText,
    exactText: originalText,
    sourceValue: value,
    unrounded: value,
    reason: null,
    role,
    basis: meta.basis,
    company: meta.company,
    iso,
    isZero,
    residualNonZero,
    compactApplied: compact !== null,
    compactSuffix,
    negative: chosenNegative,
    sourceNegative: parsed.negative,
    roundedToZero: !compact && parsed.magnitude !== 0n && rounded.magnitude === 0n,
    precision: targetScale,
    displayPrecision: compact ? compact.compactDigits : targetScale,
    grouping,
    displayMode: requestedDisplay,
    sourceScale: parsed.scale,
  };
}

// Synthetic Settings preview samples (the approved acceptance examples, no
// business data). Returns the validated preferences, a plain-language note and
// one result per typed sample: positive, negative, zero, count, ratio,
// tiny residual and an identifier key. Pure, so Node tests cover draft previews.
export function numberFormatPreview(preferences) {
  const source = preferences && typeof preferences === 'object' ? preferences : {};
  const prefs = {
    grouping: normalizeGroupingOption(source),
    decimalPlaces: normalizeDecimalPlaces(source.decimalPlaces, NUMBER_FORMAT_DEFAULTS.decimalPlaces),
    display: normalizeDisplayMode(source.display, NUMBER_FORMAT_DEFAULTS.display),
    currencyDisplay: CURRENCY_DISPLAYS.includes(source.currencyDisplay)
      ? source.currencyDisplay : NUMBER_FORMAT_DEFAULTS.currencyDisplay,
    negativeStyle: NEGATIVE_STYLES.includes(source.negativeStyle)
      ? source.negativeStyle : NUMBER_FORMAT_DEFAULTS.negativeStyle,
    percentDigits: normalizePercentDigits(source.percentDigits, NUMBER_FORMAT_DEFAULTS.percentDigits),
  };
  const amount = (value) => formatNumber(value, { ...prefs, role: 'amount', iso: 'AED' });
  let note;
  if (prefs.decimalPlaces === 'currency') {
    note = 'Currency precision: BHD and KWD 3 decimals, JPY 0, other currencies 2. Counts stay whole and percentages use the digits beside them.';
  } else if (prefs.decimalPlaces === 'original') {
    note = 'Original precision keeps each returned value\u2019s decimal places. Counts stay whole.';
  } else {
    const plural = prefs.decimalPlaces === 1 ? '' : 's';
    note = `Amounts show ${prefs.decimalPlaces} decimal place${plural}; percentages use up to ${prefs.percentDigits}. Counts stay whole.`;
  }
  return {
    preferences: prefs,
    note,
    samples: [
      { key: 'positive', label: 'Positive amount · AED', source: '4307094.84', result: amount('4307094.84') },
      { key: 'negative', label: 'Negative amount · AED', source: '-155245.800000', result: amount('-155245.800000') },
      { key: 'zero', label: 'Zero amount · AED', source: '0', result: amount('0') },
      { key: 'count', label: 'Count · invoice lines', source: '100100', result: formatNumber('100100', { ...prefs, role: 'count' }) },
      { key: 'ratio', label: 'Ratio · share of total', source: '0.1715', result: formatNumber('0.1715', { ...prefs, role: 'ratio' }) },
      { key: 'residual', label: 'Tiny residual · AED', source: '0.004', result: amount('0.004') },
      { key: 'key', label: 'Company key / fiscal year', source: '00010', result: formatIdentifier('00010') },
    ],
  };
}

export function formatAmount(value, options = {}) {
  return formatNumber(value, { ...options, role: 'amount' });
}

export function formatCount(value, options = {}) {
  return formatNumber(value, { ...options, role: 'count' });
}

export function formatRatio(value, options = {}) {
  return formatNumber(value, { ...options, role: 'ratio' });
}

export function formatPercentage(value, options = {}) {
  return formatNumber(value, { ...options, role: 'percentage' });
}

export function formatPercentagePoints(value, options = {}) {
  return formatNumber(value, { ...options, role: 'percentagePoints' });
}

export function formatIdentifier(value, options = {}) {
  return formatNumber(value, { ...options, role: 'identifier' });
}

// Canonical rounded decimal string (half away from zero). Used for display
// detail and tests; never mutate source strings or use binary arithmetic.
export function roundDecimalString(value, decimalPlaces) {
  const parsed = parseExactDecimal(value);
  if (!parsed || !Number.isInteger(decimalPlaces) || decimalPlaces < 0) return null;
  const rounded = roundMagnitude(parsed.magnitude, parsed.scale, decimalPlaces);
  if (rounded.magnitude === 0n) {
    return decimalPlaces > 0 ? `0.${'0'.repeat(decimalPlaces)}` : '0';
  }
  const { whole, fraction } = scaledDigits(rounded.magnitude, decimalPlaces);
  const sign = parsed.negative ? '-' : '';
  return fraction ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

function compareParsed(left, right) {
  const scale = Math.max(left.scale, right.scale);
  const leftValue = (left.negative ? -1n : 1n) * left.magnitude * 10n ** BigInt(scale - left.scale);
  const rightValue = (right.negative ? -1n : 1n) * right.magnitude * 10n ** BigInt(scale - right.scale);
  if (leftValue < rightValue) return -1;
  if (leftValue > rightValue) return 1;
  return 0;
}

// Exact decimal comparison. Returns null when either value is not a valid
// canonical decimal string (or BigInt for whole counts).
export function compareExactDecimal(left, right) {
  const a = parseComparable(left);
  const b = parseComparable(right);
  if (!a || !b) return null;
  return compareParsed(a, b);
}

// Total ordering for presentation sorting: valid values compare exactly and
// missing/invalid values sort last; two missing values tie.
export function compareExactValues(left, right) {
  const a = parseComparable(left);
  const b = parseComparable(right);
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return compareParsed(a, b);
}

// Stable sort by exact decimal strings (or BigInt counts). Missing/invalid
// values stay last in both directions; ties keep their original order.
export function sortByExact(rows, selector, direction = 'asc') {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const get = typeof selector === 'function'
    ? selector
    : (row) => (typeof selector === 'string' ? row?.[selector] : row);
  const sign = direction === 'desc' ? -1 : 1;
  return list
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const a = parseComparable(get(left.row));
      const b = parseComparable(get(right.row));
      if (!a && !b) return left.index - right.index;
      if (!a) return 1;
      if (!b) return -1;
      const compared = compareParsed(a, b);
      return compared === 0 ? left.index - right.index : compared * sign;
    })
    .map((entry) => entry.row);
}
