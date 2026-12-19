// Pure helpers for the Home invoice-trend chart primitive.
//
// No React, no DOM, no external chart library. Money stays an exact decimal
// string: parsing and magnitude comparison use BigInt only, never Number on a
// money value. Geometry coordinates are presentation-only percentages in the
// 0..100 space, returned as fixed two-decimal strings so no money passes
// through Number and unit tests can assert exact positions.

// Exact server decimal strings carry no thousands separators; well-formed comma
// grouping is accepted so a separator-formatted value stays exact instead of
// silently becoming a gap, while malformed grouping still returns null.
const DECIMAL_PATTERN = /^(-?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/;

// Parse an exact decimal string into an absolute BigInt magnitude and a scale.
// Returns null for anything else (including null gaps and JS numbers) so a gap
// is never turned into zero.
export function parseDecimal(value) {
  if (typeof value !== 'string') return null;
  const match = DECIMAL_PATTERN.exec(value.trim());
  if (!match) return null;
  const fraction = match[3] ?? '';
  const whole = match[2].replaceAll(',', '');
  const magnitude = BigInt(`${whole}${fraction}`);
  const negative = match[1] === '-' && magnitude !== 0n;
  return { negative, magnitude, scale: fraction.length };
}

// Largest decimal scale across valid values; gaps and invalid strings ignored.
export function decimalScale(values) {
  let scale = 0;
  for (const value of Array.isArray(values) ? values : []) {
    const parsed = parseDecimal(value);
    if (parsed && parsed.scale > scale) scale = parsed.scale;
  }
  return scale;
}

// Signed BigInt magnitude at a common scale. Never rounds or truncates: a
// value with more decimal places than the requested scale returns null.
// With no scale argument the value's own scale is used.
export function decimalMagnitude(value, scale) {
  const parsed = parseDecimal(value);
  if (!parsed) return null;
  const target = scale === undefined ? parsed.scale : scale;
  if (!Number.isInteger(target) || target < 0 || target < parsed.scale) return null;
  const magnitude = parsed.magnitude * 10n ** BigInt(target - parsed.scale);
  return parsed.negative ? -magnitude : magnitude;
}

// Exact decimal text for a scaled BigInt. With trim: true only trailing
// fractional zeros are removed; the numeric value is unchanged.
export function formatDecimal(unscaled, scale, options = {}) {
  if (typeof unscaled !== 'bigint' || !Number.isInteger(scale) || scale < 0) {
    throw new TypeError('formatDecimal expects a BigInt and a non-negative integer scale');
  }
  const negative = unscaled < 0n;
  const digits = (negative ? -unscaled : unscaled).toString();
  let whole = digits;
  let fraction = '';
  if (scale > 0) {
    const padded = digits.padStart(scale + 1, '0');
    whole = padded.slice(0, padded.length - scale);
    fraction = padded.slice(padded.length - scale);
  }
  if (options.trim && fraction) fraction = fraction.replace(/0+$/, '');
  const sign = negative ? '-' : '';
  return fraction ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

// Compact display text for one y-axis tick only. Ordinary values below 1,000
// stay as returned; longer magnitudes round half-up to two decimals at k/m/b/t
// using BigInt only, so a long exact label (22008067.690000) cannot widen or
// clip the plot. The exact returned value stays in the chart table and point
// aria labels; this helper never feeds a data value or total.
export function compactTickLabel(label) {
  const parsed = parseDecimal(label);
  if (!parsed) return String(label ?? '');
  if (parsed.magnitude === 0n) return '0';
  const suffixes = ['', 'k', 'm', 'b', 't'];
  const baseScale = 10n ** BigInt(parsed.scale);
  if (parsed.magnitude < 1000n * baseScale) return String(label).trim();
  let index = 0;
  let divisor = 1n;
  while (index < suffixes.length - 1 && parsed.magnitude >= divisor * 1000n * baseScale) {
    divisor *= 1000n;
    index += 1;
  }
  const roundHundredths = () => {
    const numerator = parsed.magnitude * 100n;
    const denominator = baseScale * divisor;
    const quotient = numerator / denominator;
    return (numerator % denominator) * 2n >= denominator ? quotient + 1n : quotient;
  };
  let rounded = roundHundredths();
  while (rounded >= 100000n && index < suffixes.length - 1) {
    index += 1;
    divisor *= 1000n;
    rounded = roundHundredths();
  }
  if (rounded === 0n) return '0';
  const sign = parsed.negative ? '-' : '';
  return `${sign}${rounded / 100n}.${String(rounded % 100n).padStart(2, '0')}${suffixes[index]}`;
}
export function hasValue(value) {
  return parseDecimal(value) !== null;
}

export function hasDrawableValues(rows) {
  return Array.isArray(rows) && rows.some((row) => row && hasValue(row.value));
}

function rawDomain(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const scale = decimalScale(list.map((row) => row?.value));
  let top = 0n;
  let bottom = 0n;
  for (const row of list) {
    const magnitude = decimalMagnitude(row?.value, scale);
    if (magnitude === null) continue;
    if (magnitude > top) top = magnitude;
    if (magnitude < bottom) bottom = magnitude;
  }
  return { scale, top, bottom };
}

// Common exact scale and vertical domain, always including the zero baseline.
// Mixed signs use the returned extremes (zero-anchored). An all-negative
// series uses a symmetric domain [-m, +m] so zero sits mid-axis; an all-zero
// series uses a presentation-only 0..1 unit scale so its three ticks stay
// distinct instead of stacking at one point. Data values are never altered.
export function chartDomain(rows) {
  const raw = rawDomain(rows);
  if (raw.top === 0n && raw.bottom === 0n) {
    return { scale: raw.scale, top: 10n ** BigInt(raw.scale), bottom: 0n };
  }
  if (raw.top === 0n && raw.bottom < 0n) {
    return { scale: raw.scale, top: -raw.bottom, bottom: raw.bottom };
  }
  return raw;
}

// Vertical coordinate in hundredths of a percent (0 = top, 10000 = bottom).
function yHundredths(magnitude, domain) {
  if (domain.top === domain.bottom) return 10000n;
  const span = domain.top - domain.bottom;
  const ratio = ((magnitude - domain.bottom) * 10000n) / span;
  return 10000n - ratio;
}

function coordString(hundredths) {
  const whole = hundredths / 100n;
  const fraction = hundredths % 100n;
  return `${whole}.${fraction.toString().padStart(2, '0')}`;
}

function xHundredths(index, count) {
  if (count <= 1) return 5000n;
  return (BigInt(2 * index + 1) * 10000n) / BigInt(2 * count);
}

function xCoordinate(index, count) {
  return coordString(xHundredths(index, count));
}

// Chart-scale vertical coordinate for a scaled magnitude, as a 0..100 string.
export function yCoordinate(magnitude, domain) {
  return coordString(yHundredths(magnitude, domain));
}

// Y-axis ticks (max, half, 0), each with its exact label and position.
// The max label is the returned maximum value string verbatim when a positive
// value exists; symmetric all-negative and all-zero fallback domains derive
// its exact scale bound. Half is exact (one extra decimal place when needed)
// and trims only trailing fractional zeros, never rounding; zero is always "0".
export function axisTicks(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const raw = rawDomain(list);
  const domain = chartDomain(list);
  let maxMagnitude = 0n;
  let maxLabel = '0';
  for (const row of list) {
    const magnitude = decimalMagnitude(row?.value, raw.scale);
    if (magnitude !== null && magnitude > maxMagnitude) {
      maxMagnitude = magnitude;
      maxLabel = String(row.value).trim();
    }
  }
  if (raw.top === 0n) {
    maxLabel = raw.bottom < 0n
      ? formatDecimal(-raw.bottom, raw.scale, { trim: true })
      : formatDecimal(domain.top, domain.scale, { trim: true });
  }
  const halfLabel = formatDecimal(domain.top * 5n, domain.scale + 1, { trim: true });
  const maxY = coordString(yHundredths(domain.top, domain));
  const zeroY = coordString(yHundredths(0n, domain));
  const doubled = {
    scale: domain.scale + 1,
    top: domain.top * 10n,
    bottom: domain.bottom * 10n,
  };
  const halfY = coordString(yHundredths(domain.top * 5n, doubled));
  return {
    max: { label: maxLabel, y: maxY },
    half: { label: halfLabel, y: halfY },
    zero: { label: '0', y: zeroY },
  };
}

// Gap-aware point positions. The result has one entry per input row, in order;
// a null/invalid value keeps its x slot but has hasValue: false and y: null,
// and never becomes a point.
export function pointPositions(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const domain = chartDomain(list);
  const count = list.length;
  return list.map((row, index) => {
    const base = {
      key: row?.key ?? String(index),
      label: row?.label ?? '',
      index,
      value: row?.value ?? null,
      currency: row?.currency ?? null,
      x: xCoordinate(index, count),
    };
    const magnitude = decimalMagnitude(row?.value, domain.scale);
    if (magnitude === null) {
      return { ...base, hasValue: false, y: null, negative: false };
    }
    return {
      ...base,
      hasValue: true,
      y: coordString(yHundredths(magnitude, domain)),
      negative: magnitude < 0n,
    };
  });
}

// Consecutive runs of points for a line. A gap ends the run so no line segment
// ever bridges a missing month; runs with fewer than two points draw no line.
export function lineSegments(positions) {
  const segments = [];
  let run = [];
  for (const point of Array.isArray(positions) ? positions : []) {
    if (point && point.hasValue && point.y !== null) {
      run.push({ x: point.x, y: point.y });
    } else if (run.length > 0) {
      segments.push(run);
      run = [];
    }
  }
  if (run.length > 0) segments.push(run);
  return segments.filter((segment) => segment.length > 1);
}

// Bar geometry from the zero baseline. Positive values rise above the
// baseline, negative values hang below it, zero has zero height, and a gap
// keeps its horizontal slot with no bar (hasValue: false, y/height null).
export function barGeometry(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const domain = chartDomain(list);
  const count = list.length;
  const baseline = yHundredths(0n, domain);
  const slot = count > 0 ? 10000n / BigInt(count) : 0n;
  const width = (slot * 6n) / 10n;
  return list.map((row, index) => {
    const center = xHundredths(index, count);
    const left = center - width / 2n;
    const base = {
      key: row?.key ?? String(index),
      label: row?.label ?? '',
      index,
      value: row?.value ?? null,
      currency: row?.currency ?? null,
      x: coordString(left),
      width: coordString(width),
      baselineY: coordString(baseline),
    };
    const magnitude = decimalMagnitude(row?.value, domain.scale);
    if (magnitude === null) {
      return { ...base, hasValue: false, y: null, height: null, negative: false };
    }
    const valueY = yHundredths(magnitude, domain);
    const negative = magnitude < 0n;
    const top = negative ? baseline : valueY;
    const height = negative
      ? (valueY > baseline ? valueY - baseline : 0n)
      : (baseline > valueY ? baseline - valueY : 0n);
    return {
      ...base,
      hasValue: true,
      y: coordString(top),
      height: coordString(height),
      negative,
    };
  });
}

// Month labels for every input row (including gap months), at the same x slot
// as the points/bars.
export function monthLabels(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const count = list.length;
  return list.map((row, index) => ({
    key: row?.key ?? String(index),
    label: row?.label ?? '',
    index,
    x: xCoordinate(index, count),
  }));
}

// Exact accessible label for a point/bar/drill button. Returns null for a gap
// or invalid value so no button/action is offered for a missing month.
export function pointAriaLabel(row, fallbackCurrency) {
  if (!row || !hasValue(row.value)) return null;
  const currency = row.currency ?? fallbackCurrency ?? '';
  const suffix = currency ? ` ${currency}` : '';
  return `Open ${row.label ?? ''} invoices, ${row.value}${suffix}`;
}
