// The JSX wiring (gap-button omission, aria-hidden SVG, table drill, and the
// prefers-reduced-motion / forced-colors rules) is covered by the e2e suite
// once HomeChart is wired into Home; these tests cover the pure helpers only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  axisTicks,
  barGeometry,
  chartDomain,
  compactTickLabel,
  decimalMagnitude,
  decimalScale,
  formatDecimal,
  hasDrawableValues,
  hasValue,
  lineSegments,
  monthLabels,
  parseDecimal,
  pointAriaLabel,
  pointPositions,
  yCoordinate,
} from '../app/dashboard/home-chart.js';

const row = (key, label, value, currency = 'EUR') => ({ key, label, value, currency });

test('parseDecimal keeps exact decimal strings and refuses non-strings', () => {
  assert.deepEqual(parseDecimal('12.50'), { negative: false, magnitude: 1250n, scale: 2 });
  assert.deepEqual(parseDecimal('-12.50'), { negative: true, magnitude: 1250n, scale: 2 });
  assert.deepEqual(parseDecimal('-0.00'), { negative: false, magnitude: 0n, scale: 2 });
  assert.deepEqual(parseDecimal('0'), { negative: false, magnitude: 0n, scale: 0 });
  for (const input of [null, undefined, '', 'abc', '1e3', '12.', '.5', 12, 12.5]) {
    assert.equal(parseDecimal(input), null);
  }
  // Well-formed thousands separators stay exact rather than becoming a gap.
  assert.deepEqual(parseDecimal('1,234.50'), {
    negative: false, magnitude: 123450n, scale: 2,
  });
  assert.deepEqual(parseDecimal('-1,234,567.89'), {
    negative: true, magnitude: 123456789n, scale: 2,
  });
  for (const input of ['1,23', ',123', '12,34,567', '1,2345', '-1,23.45']) {
    assert.equal(parseDecimal(input), null);
  }
});

test('decimalMagnitude uses BigInt only and never rounds or truncates', () => {
  assert.equal(decimalMagnitude('12.50'), 1250n);
  assert.equal(decimalMagnitude('-12.50'), -1250n);
  assert.equal(decimalMagnitude('12.5', 3), 12500n);
  assert.equal(decimalMagnitude('12', 2), 1200n);
  assert.equal(decimalMagnitude('0.00'), 0n);
  assert.equal(decimalMagnitude('-0.00'), 0n);
  assert.equal(decimalMagnitude('12.345', 2), null);
  assert.equal(decimalMagnitude('1,234.50'), 123450n);
  assert.equal(decimalMagnitude('-1,234,567.89'), -123456789n);
  assert.equal(decimalMagnitude('1,23.45'), null);
  assert.equal(decimalMagnitude(null), null);
  assert.equal(decimalMagnitude('not-a-number'), null);
  assert.equal(
    decimalMagnitude('123456789012345678901234.56'),
    12345678901234567890123456n,
  );
  assert.equal(
    decimalMagnitude('-123456789012345678901234.56'),
    -12345678901234567890123456n,
  );
});

test('decimalScale finds the largest exact scale and ignores gaps', () => {
  assert.equal(decimalScale(['1', '2.50', null, '3.125', 'bad']), 3);
  assert.equal(decimalScale([null, undefined, 'bad']), 0);
  assert.equal(decimalScale([]), 0);
  assert.equal(decimalScale(null), 0);
});

test('formatDecimal formats exact BigInt magnitudes without Number', () => {
  assert.equal(formatDecimal(1250n, 2), '12.50');
  assert.equal(formatDecimal(-5n, 2), '-0.05');
  assert.equal(formatDecimal(0n, 2), '0.00');
  assert.equal(formatDecimal(5n, 0), '5');
  assert.equal(formatDecimal(12345678901234567890123456n, 2), '123456789012345678901234.56');
  assert.equal(formatDecimal(50000n, 3, { trim: true }), '50');
  assert.equal(formatDecimal(50005n, 3, { trim: true }), '50.005');
  assert.throws(() => formatDecimal(1, 2), TypeError);
});

test('compactTickLabel compacts long axis labels only and handles boundaries', () => {
  // Zero and small labels stay compact/unchanged for ordinary axes.
  assert.equal(compactTickLabel('0'), '0');
  assert.equal(compactTickLabel('0.00'), '0');
  assert.equal(compactTickLabel('-0.00'), '0');
  assert.equal(compactTickLabel('100.00'), '100.00');
  assert.equal(compactTickLabel('50.005'), '50.005');
  // Negative magnitudes keep the sign and round half-up at the same scale.
  assert.equal(compactTickLabel('-22008067.690000'), '-22.01m');
  assert.equal(compactTickLabel('-125.2500'), '-125.2500');
  // Exactly one million is one million, not one thousand.
  assert.equal(compactTickLabel('1000000'), '1.00m');
  assert.equal(compactTickLabel('1000000.00'), '1.00m');
  // Rounding at the suffix boundary promotes 999.995k to 1.00m.
  assert.equal(compactTickLabel('999999.995'), '1.00m');
  assert.equal(compactTickLabel('999994.995'), '999.99k');
  // A very long exact decimal rounds once with BigInt only.
  assert.equal(compactTickLabel('9007199254740993.125000'), '9007.20t');
  assert.equal(compactTickLabel('bad'), 'bad');
});

test('hasValue and hasDrawableValues distinguish gaps from zero', () => {
  assert.equal(hasValue('0.00'), true);
  assert.equal(hasValue('12.50'), true);
  assert.equal(hasValue(null), false);
  assert.equal(hasValue('bad'), false);
  assert.equal(hasDrawableValues([row('a', '2025-01', null)]), false);
  assert.equal(hasDrawableValues([row('a', '2025-01', null), row('b', '2025-02', '0')]), true);
  assert.equal(hasDrawableValues([]), false);
  assert.equal(hasDrawableValues(null), false);
});

test('chartDomain includes zero and normalises all-zero and all-negative series', () => {
  assert.deepEqual(chartDomain([
    row('a', '2025-01', '10.00'),
    row('b', '2025-02', null),
    row('c', '2025-03', '-5.50'),
  ]), { scale: 2, top: 1000n, bottom: -550n });
  // No drawable values: presentation-only 0..1 fallback at the current scale.
  assert.deepEqual(chartDomain([row('a', '2025-01', null)]), { scale: 0, top: 1n, bottom: 0n });
  // All-negative: symmetric around zero so the baseline sits mid-axis.
  assert.deepEqual(chartDomain([row('a', '2025-01', '-3.25')]), {
    scale: 2, top: 325n, bottom: -325n,
  });
  // All-zero: presentation-only zero-anchored 0..1 fallback keeps ticks distinct.
  assert.deepEqual(chartDomain([row('a', '2025-01', '0.00')]), {
    scale: 2, top: 100n, bottom: 0n,
  });
});

test('axisTicks labels max, half and zero with exact values and positions', () => {
  const ticks = axisTicks([
    row('a', '2025-01', '20.00'),
    row('b', '2025-02', '100.00'),
  ]);
  assert.deepEqual(ticks, {
    max: { label: '100.00', y: '0.00' },
    half: { label: '50', y: '50.00' },
    zero: { label: '0', y: '100.00' },
  });

  // An odd maximum halves exactly with one extra decimal, never rounded.
  const odd = axisTicks([row('a', '2025-01', '100.01')]);
  assert.equal(odd.max.label, '100.01');
  assert.equal(odd.half.label, '50.005');
  assert.equal(odd.zero.label, '0');
  assert.equal(odd.max.y, '0.00');
  assert.equal(odd.zero.y, '100.00');
});

test('axisTicks keeps zero above the bottom when negative values exist', () => {
  const ticks = axisTicks([
    row('a', '2025-01', '100.00'),
    row('b', '2025-02', '-50.00'),
  ]);
  assert.deepEqual(ticks, {
    max: { label: '100.00', y: '0.00' },
    half: { label: '50', y: '33.34' },
    zero: { label: '0', y: '66.67' },
  });
});

test('axisTicks keeps all-negative ticks distinct on a symmetric domain', () => {
  const single = axisTicks([row('a', '2025-01', '-10.00')]);
  assert.deepEqual(single, {
    max: { label: '10', y: '0.00' },
    half: { label: '5', y: '25.00' },
    zero: { label: '0', y: '50.00' },
  });

  const series = axisTicks([
    row('a', '2025-01', '-10'),
    row('b', '2025-02', '-20'),
  ]);
  assert.deepEqual(series, {
    max: { label: '20', y: '0.00' },
    half: { label: '10', y: '25.00' },
    zero: { label: '0', y: '50.00' },
  });
});

test('axisTicks keeps all-zero ticks distinct on a zero-anchored fallback domain', () => {
  const zeros = axisTicks([row('a', '2025-01', '0.00')]);
  assert.deepEqual(zeros, {
    max: { label: '1', y: '0.00' },
    half: { label: '0.5', y: '50.00' },
    zero: { label: '0', y: '100.00' },
  });
  assert.notEqual(zeros.max.y, zeros.half.y);
  assert.notEqual(zeros.half.y, zeros.zero.y);
});

test('pointPositions keep gaps as gaps and never place a point for them', () => {
  const positions = pointPositions([
    row('a', '2025-01', '100.00'),
    row('b', '2025-02', null),
    row('c', '2025-03', '50.00'),
  ]);
  assert.equal(positions.length, 3);
  assert.deepEqual(positions[0], {
    key: 'a', label: '2025-01', index: 0, value: '100.00', currency: 'EUR',
    x: '16.66', hasValue: true, y: '0.00', negative: false,
  });
  assert.deepEqual(positions[1], {
    key: 'b', label: '2025-02', index: 1, value: null, currency: 'EUR',
    x: '50.00', hasValue: false, y: null, negative: false,
  });
  assert.deepEqual(positions[2], {
    key: 'c', label: '2025-03', index: 2, value: '50.00', currency: 'EUR',
    x: '83.33', hasValue: true, y: '50.00', negative: false,
  });
});

test('pointPositions handle a single point, negative values and invalid strings', () => {
  const single = pointPositions([row('a', '2025-01', '10')]);
  assert.equal(single[0].x, '50.00');
  assert.equal(single[0].y, '0.00');

  const mixed = pointPositions([
    row('a', '2025-01', '10'),
    row('b', '2025-02', '-10'),
    row('c', '2025-03', '0'),
    row('d', '2025-04', 'bad'),
  ]);
  assert.equal(mixed[0].y, '0.00');
  assert.equal(mixed[1].y, '100.00');
  assert.equal(mixed[1].negative, true);
  assert.equal(mixed[2].y, '50.00');
  assert.equal(mixed[2].hasValue, true);
  assert.equal(mixed[3].hasValue, false);
  assert.equal(mixed[3].y, null);
});

test('lineSegments break at gaps and draw nothing across a missing month', () => {
  const positions = pointPositions([
    row('a', '2025-01', '1'),
    row('b', '2025-02', '2'),
    row('c', '2025-03', null),
    row('d', '2025-04', '3'),
    row('e', '2025-05', '4'),
    row('f', '2025-06', '5'),
  ]);
  const segments = lineSegments(positions);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].length, 2);
  assert.equal(segments[1].length, 3);
  assert.deepEqual(segments[0].map((point) => point.x), [positions[0].x, positions[1].x]);
  assert.deepEqual(segments[1].map((point) => point.x), [
    positions[3].x, positions[4].x, positions[5].x,
  ]);
  // No segment endpoint sits at the gap's x slot.
  for (const segment of segments) {
    for (const point of segment) assert.notEqual(point.x, positions[2].x);
  }
});

test('lineSegments draw no line for isolated single values or all gaps', () => {
  const isolated = pointPositions([
    row('a', '2025-01', null),
    row('b', '2025-02', '5'),
    row('c', '2025-03', null),
  ]);
  assert.deepEqual(lineSegments(isolated), []);
  const gaps = pointPositions([row('a', '2025-01', null), row('b', '2025-02', null)]);
  assert.deepEqual(lineSegments(gaps), []);
});

test('barGeometry starts at the zero baseline and puts negatives below it', () => {
  const bars = barGeometry([
    row('a', '2025-01', '10'),
    row('b', '2025-02', '-10'),
    row('c', '2025-03', '0'),
    row('d', '2025-04', null),
  ]);
  assert.equal(bars.length, 4);
  assert.deepEqual(bars[0], {
    key: 'a', label: '2025-01', index: 0, value: '10', currency: 'EUR',
    x: '5.00', width: '15.00', baselineY: '50.00',
    hasValue: true, y: '0.00', height: '50.00', negative: false,
  });
  assert.deepEqual(bars[1], {
    key: 'b', label: '2025-02', index: 1, value: '-10', currency: 'EUR',
    x: '30.00', width: '15.00', baselineY: '50.00',
    hasValue: true, y: '50.00', height: '50.00', negative: true,
  });
  assert.deepEqual(bars[2], {
    key: 'c', label: '2025-03', index: 2, value: '0', currency: 'EUR',
    x: '55.00', width: '15.00', baselineY: '50.00',
    hasValue: true, y: '50.00', height: '0.00', negative: false,
  });
  assert.deepEqual(bars[3], {
    key: 'd', label: '2025-04', index: 3, value: null, currency: 'EUR',
    x: '80.00', width: '15.00', baselineY: '50.00',
    hasValue: false, y: null, height: null, negative: false,
  });
  // Positive bar ends at the baseline; negative bar starts at the baseline.
  assert.equal(bars[0].y, '0.00');
  assert.equal(bars[0].height, bars[0].baselineY);
  assert.equal(bars[1].y, bars[1].baselineY);
});

test('barGeometry keeps decimal values exact at the shared scale', () => {
  const bars = barGeometry([
    row('a', '2025-01', '12.50'),
    row('b', '2025-02', '0.25'),
  ]);
  // Domain 0..12.50 at scale 2; baseline at 100.00.
  assert.equal(bars[0].baselineY, '100.00');
  assert.equal(bars[0].y, '0.00');
  assert.equal(bars[0].height, '100.00');
  assert.equal(bars[1].y, '98.00');
  assert.equal(bars[1].height, '2.00');
});

test('monthLabels cover every month including gaps and align with point x', () => {
  const rows = [
    row('a', '2025-01', '1'),
    row('b', '2025-02', null),
    row('c', '2025-03', '3'),
  ];
  const labels = monthLabels(rows);
  const points = pointPositions(rows);
  assert.deepEqual(labels, [
    { key: 'a', label: '2025-01', index: 0, x: '16.66' },
    { key: 'b', label: '2025-02', index: 1, x: '50.00' },
    { key: 'c', label: '2025-03', index: 2, x: '83.33' },
  ]);
  assert.deepEqual(labels.map((item) => item.x), points.map((point) => point.x));
});

test('yCoordinate exposes the same presentation mapping', () => {
  const domain = { scale: 0, top: 100n, bottom: 0n };
  assert.equal(yCoordinate(0n, domain), '100.00');
  assert.equal(yCoordinate(50n, domain), '50.00');
  assert.equal(yCoordinate(100n, domain), '0.00');
});

test('pointAriaLabel matches the exact accessible drill label', () => {
  assert.equal(
    pointAriaLabel(row('a', '2025-01', '1234.50', 'EUR'), 'USD'),
    'Open 2025-01 invoices, 1234.50 EUR',
  );
  assert.equal(
    pointAriaLabel(row('a', '2025-01', '1234.50', null), 'USD'),
    'Open 2025-01 invoices, 1234.50 USD',
  );
  assert.equal(
    pointAriaLabel(row('a', '2025-01', '1234.50', null), undefined),
    'Open 2025-01 invoices, 1234.50',
  );
  assert.equal(pointAriaLabel(row('a', '2025-01', null), 'EUR'), null);
  assert.equal(pointAriaLabel(row('a', '2025-01', 'bad'), 'EUR'), null);
  assert.equal(pointAriaLabel(null, 'EUR'), null);
});
