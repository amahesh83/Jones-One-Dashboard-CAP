// Accessible chart primitives for the Company First screens.
//
// All four charts are prop-driven and use only approved presentation series
// passed by the caller: no fetching, no summing, no mixed-currency totals and
// no formatting of money through Number. Money arrives as exact decimal
// strings and is formatted only through the injected formatValue/formatExact
// functions. Charts render with SVG and real <button> controls, so keyboard,
// pointer, screen reader text, resize observation and disposal all have a
// small, explicit lifecycle surface.
import { useEffect, useId, useRef, useState } from 'react';
import { StatePanel } from './primitives.jsx';
import {
  barGeometry, chartCaption, compactTickLabel, comparisonGuard,
  compositionGuard, defaultFormatValue, formattedWithIso, formatterIso,
  formatterResult, lineSegments, normalizeState, rovingTabIndex, seriesBars,
  showXLabel, trendGeometry, trendPointAriaLabel,
} from './model.js';

const formatFn = (fn) => (typeof fn === 'function' ? fn : defaultFormatValue);

function mergeMeta(model, meta) {
  const base = model && typeof model.meta === 'object' && model.meta ? model.meta : {};
  const extra = meta && typeof meta === 'object' ? meta : {};
  return {
    metric: extra.metric ?? base.metric ?? model?.metric ?? '',
    unit: extra.unit ?? base.unit ?? model?.unit ?? '',
    population: extra.population ?? base.population ?? model?.population ?? '',
    period: extra.period ?? base.period ?? model?.period ?? '',
    coverage: extra.coverage ?? base.coverage ?? model?.coverage ?? '',
  };
}

// Observe the available width for responsive label density. Cleans up the
// ResizeObserver (or window listener fallback) on unmount.
export function useChartWidth(ref, fallback = 640) {
  const [width, setWidth] = useState(fallback);
  // The plot mounts only once rows have loaded, after this component's first
  // render, so the element is re-read on every render (AUD-38).
  const [element, setElement] = useState(null);
  useEffect(() => { setElement(ref?.current ?? null); });
  useEffect(() => {
    if (!element) return undefined;
    const measure = () => {
      const next = typeof element.getBoundingClientRect === 'function'
        ? element.getBoundingClientRect().width
        : Number(element.clientWidth);
      if (Number.isFinite(next) && next > 0) setWidth(Math.round(next));
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    return undefined;
  }, [element]);
  return width;
}

// Safe teardown helper for a future chart instance (for example ECharts) or
// any disposer returned by a chart factory. Never throws on a dead instance.
export function disposeChart(instance) {
  if (!instance) return;
  try {
    if (typeof instance.dispose === 'function') instance.dispose();
    else if (typeof instance.destroy === 'function') instance.destroy();
  } catch {
    // The instance was already disposed; nothing further to release.
  }
}

function scrollRegionKeys(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const target = event.currentTarget;
  target.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1)
    * Math.round(target.clientWidth * 0.8);
}

export function ChartDataTable({ summary, caption, columns, rows, regionLabel }) {
  return (
    <details className="cf-data">
      <summary>{summary}</summary>
      <div
        className="cf-scroll"
        role="region"
        aria-label={regionLabel || caption || summary}
        tabIndex={0}
        onKeyDown={scrollRegionKeys}
      >
        <table className="cf-datatable">
          {caption ? <caption>{caption}</caption> : null}
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={column.align === 'right' ? 'cf-amount' : undefined}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                {columns.map((column, index) => (
                  index === 0
                    ? <th key={column.key} scope="row">{row[column.key]}</th>
                    : (
                      <td key={column.key} className={column.align === 'right' ? 'cf-amount' : undefined}>
                        {row[column.key]}
                      </td>
                    )
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function ChartHeader({ titleId, title, metaInfo, subtitle, right = null }) {
  return (
    <>
      <div className="cf-pair cf-charthead">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle ? <div className="cf-sub">{subtitle}</div> : null}
        </div>
        {right}
      </div>
      {chartCaption(metaInfo) ? <p className="cf-meta">{chartCaption(metaInfo)}</p> : null}
    </>
  );
}

function PanelFrame({ titleId, className, children }) {
  return (
    <section className={`cf-panel cf-pad${className ? ` ${className}` : ''}`} aria-labelledby={titleId}>
      {children}
    </section>
  );
}

function chartRowAria({ label, exact, iso, status, detail, unit }) {
  const bits = [label];
  bits.push([iso, exact].filter(Boolean).join(' ') || 'No value');
  if (unit) bits.push(unit);
  if (detail) bits.push(detail);
  if (status) bits.push(status);
  return bits.join(', ');
}

// TrendChart: line or bars over ordered periods. Gaps stay gaps, zero is a
// real point, negatives are visibly signed, every drawable period is a real
// keyboard/pointer button and the exact values are in the accessible table.
export function TrendChart({
  model,
  meta,
  title,
  mode,
  onModeChange,
  selectedKey,
  onSelect,
  onReset,
  onRetry,
  onDrill,
  formatValue = defaultFormatValue,
  formatExact = formatValue,
  emptyReason,
}) {
  const generatedId = useId();
  const safeId = generatedId.replace(/[^A-Za-z0-9_-]/g, '');
  const titleId = `cf-trend-title-${safeId}`;
  const gradientId = `cf-wash-${safeId}`;
  const wrapRef = useRef(null);
  const pointRefs = useRef([]);
  const width = useChartWidth(wrapRef, 640);
  const [innerMode, setInnerMode] = useState('line');
  const [innerSelected, setInnerSelected] = useState(null);
  const [hoverKey, setHoverKey] = useState(null);

  const data = model && typeof model === 'object' ? model : {};
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const format = formatFn(formatValue);
  const formatExactValue = formatFn(formatExact);
  const metaInfo = mergeMeta(data, meta);
  const state = normalizeState(data.state) ?? (Array.isArray(data.rows) ? 'ready' : 'empty');
  const activeMode = mode ?? data.mode ?? innerMode;
  const isBars = activeMode === 'bars';
  const selected = selectedKey !== undefined ? selectedKey : innerSelected;
  const readyish = state === 'ready' || state === 'partial' || state === 'stale';
  const geo = readyish ? trendGeometry(rows) : null;
  const barGeo = readyish ? barGeometry(rows) : null;
  const drawable = geo ? geo.points.filter((point) => point.hasValue) : [];
  const drawableKeys = drawable.map((point) => String(point.key));
  const single = drawable.length === 1;
  const rowsByKey = new Map(rows.map((row, index) => [String(row?.key ?? geo?.points?.[index]?.key ?? index), row]));
  const selectedPoint = selected === null || selected === undefined
    ? null
    : drawable.find((point) => String(point.key) === String(selected)) ?? null;
  const activeKey = hoverKey ?? (selectedPoint ? String(selectedPoint.key) : null);
  const hoverPoint = activeKey
    ? drawable.find((point) => String(point.key) === activeKey) ?? null
    : null;
  const hoverRow = hoverPoint ? rowsByKey.get(String(hoverPoint.key)) : null;
  const hoverBar = hoverPoint && barGeo
    ? barGeo.bars.find((bar) => String(bar.key) === String(hoverPoint.key)) ?? null
    : null;
  const showCompanyColumn = Boolean(data.showCompanyColumn || data.company || rows.some((row) => row && row.company));
  const summary = data.summary && typeof data.summary === 'object' ? data.summary : null;
  const exactResult = (row, value) => formatExactValue(value, {
    kind: data.kind ?? row?.kind ?? 'money',
    iso: row?.iso ?? data.iso ?? '',
    state: row?.status ?? state,
    measure: metaInfo.metric,
  });
  const displayExact = (row, value) => formatterResult(exactResult(row, value)).text;
  const pointLabel = (point) => {
    const row = rowsByKey.get(String(point.key)) ?? {};
    const exact = point.hasValue && row.value !== null && row.value !== undefined
      ? formatterIso(exactResult(row, row.value), row.iso ?? data.iso ?? '', { isoIncluded: row.isoIncluded ?? data.isoIncluded })
      : null;
    return trendPointAriaLabel({
      periodLabel: row.label ?? point.label ?? '',
      value: row.value ?? null,
      display: exact ? (exact.isoIncluded ? exact.display : exact.text) : '',
      iso: exact && !exact.isoIncluded ? exact.iso : '',
      unit: metaInfo.unit || data.unit || '',
      status: row.status ?? data.status ?? '',
      country: row.country ?? '',
      company: row.company ?? data.company ?? '',
    });
  };
  const selectPoint = (key) => {
    const normalized = key === null ? null : String(key);
    if (selectedKey === undefined) setInnerSelected(normalized);
    if (typeof onSelect === 'function') onSelect(normalized);
  };
  const resetSelection = () => {
    setHoverKey(null);
    if (selectedKey === undefined) setInnerSelected(null);
    if (typeof onReset === 'function') onReset();
    else if (typeof onSelect === 'function') onSelect(null);
  };
  const changeMode = (next) => {
    if (mode === undefined) setInnerMode(next);
    if (typeof onModeChange === 'function') onModeChange(next);
  };
  const moveSelection = (event, key) => {
    const currentIndex = drawableKeys.indexOf(String(key));
    if (currentIndex < 0) return;
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = Math.min(drawableKeys.length - 1, currentIndex + 1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = Math.max(0, currentIndex - 1);
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = drawableKeys.length - 1;
    else return;
    event.preventDefault();
    const nextKey = drawableKeys[nextIndex];
    selectPoint(nextKey);
    setHoverKey(nextKey);
    const target = pointRefs.current[nextIndex];
    if (target && typeof target.focus === 'function') target.focus();
  };

  const modeToggle = readyish && drawable.length > 0 ? (
    <div className="cf-seg" role="group" aria-label="Chart view">
      <button
        type="button"
        className={!isBars ? 'active' : undefined}
        aria-pressed={!isBars}
        onClick={() => changeMode('line')}
      >
        Line
      </button>
      <button
        type="button"
        className={isBars ? 'active' : undefined}
        aria-pressed={isBars}
        onClick={() => changeMode('bars')}
      >
        Bars
      </button>
    </div>
  ) : null;

  if (!readyish) {
    return (
      <PanelFrame titleId={titleId} className={state === 'loading' ? 'cf-trend-wait' : undefined}>
        <ChartHeader titleId={titleId} title={title || data.title || 'Trend'} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state={state} title={data.stateTitle} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry} skeleton="panel" />
      </PanelFrame>
    );
  }

  if (drawable.length === 0) {
    return (
      <PanelFrame titleId={titleId}>
        <ChartHeader titleId={titleId} title={title || data.title || 'Trend'} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel
          state="empty"
          reason={emptyReason || data.emptyReason || 'No reported monthly history is available for this selection.'}
          hint={data.hint}
          source={data.source}
        />
      </PanelFrame>
    );
  }

  const tooltipPoint = hoverPoint;
  const tooltipRow = hoverRow;
  const tooltipText = tooltipPoint && tooltipRow
    ? pointLabel(tooltipPoint)
    : '';
  const singleRow = single ? rowsByKey.get(String(drawable[0].key)) ?? {} : null;
  const singleIso = singleRow ? (singleRow.iso ?? data.iso ?? '') : '';
  const singleExact = single
    ? formatterIso(exactResult(singleRow, singleRow.value), singleIso, { isoIncluded: singleRow.isoIncluded ?? data.isoIncluded }).display
    : '';
  const activePointKey = selectedPoint ? String(selectedPoint.key) : drawableKeys[0];
  const tableRows = geo.points.map((point) => {
    const row = rowsByKey.get(String(point.key)) ?? {};
    return {
      key: String(point.key),
      period: row.label ?? point.label ?? '',
      exact: point.hasValue ? displayExact(row, row.value) : 'No data (gap)',
      iso: row.iso ?? data.iso ?? '',
      status: row.status ?? data.status ?? (point.hasValue ? 'ready' : 'gap'),
      company: row.company ?? data.company ?? '',
    };
  });
  const tableColumns = [
    { key: 'period', label: 'Period' },
    { key: 'exact', label: 'Exact value', align: 'right' },
    { key: 'iso', label: 'Currency' },
    { key: 'status', label: 'Status' },
    ...(showCompanyColumn ? [{ key: 'company', label: 'Company' }] : []),
  ];

  return (
    <PanelFrame titleId={titleId}>
      <ChartHeader titleId={titleId} title={title || data.title || 'Trend'} metaInfo={metaInfo} subtitle={data.subtitle} right={modeToggle} />
      {summary ? (
        <div className="cf-metric">
          {summary.value !== null && summary.value !== undefined ? (
            <strong className="cf-num">{formatterResult(format(summary.value, { kind: summary.kind ?? data.kind ?? 'money', iso: summary.iso ?? data.iso ?? '', measure: metaInfo.metric })).text}</strong>
          ) : null}
          {summary.label || summary.unit ? <span className="cf-muted">{summary.label || summary.unit}</span> : null}
          {summary.change ? <span className="cf-badge cf-tag">{summary.change}</span> : null}
        </div>
      ) : null}
      <StatePanel state={state} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry}>
        <div className="cf-plot" ref={wrapRef}>
          <div className="cf-plot-surface">
            {geo.ticks.map((tick) => (
              <span key={tick.key} className="cf-ytick" style={{ top: `${tick.y}%` }} aria-hidden="true" title={`Exact axis value: ${tick.label}`}>
                {compactTickLabel(tick.label)}
              </span>
            ))}
            <svg className="cf-plot-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="var(--cf-chart-wash)" stopOpacity=".26" />
                  <stop offset="1" stopColor="var(--cf-chart-wash)" stopOpacity=".015" />
                </linearGradient>
              </defs>
              {geo.ticks.map((tick) => (
                <line key={tick.key} className="cf-grid-line" x1="0" x2="100" y1={tick.y} y2={tick.y} vectorEffect="non-scaling-stroke" />
              ))}
              <line className="cf-zero-line" x1="0" x2="100" y1={geo.baselineY} y2={geo.baselineY} vectorEffect="non-scaling-stroke" />
              {!isBars && lineSegments(geo.points).map((segment, index) => (
                <g key={`seg-${index}`}>
                  <polygon
                    className="cf-area"
                    points={`${segment[0].x},${geo.baselineY} ${segment.map((point) => `${point.x},${point.y}`).join(' ')} ${segment[segment.length - 1].x},${geo.baselineY}`}
                    fill={`url(#${gradientId})`}
                  />
                  <polyline
                    className="cf-line-path"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                    points={segment.map((point) => `${point.x},${point.y}`).join(' ')}
                  />
                </g>
              ))}
            </svg>
            {!isBars && geo.points.map((point, position) => {
              if (!point.hasValue) return null;
              const row = rowsByKey.get(String(point.key)) ?? {};
              const selectedNow = selectedPoint && String(selectedPoint.key) === String(point.key);
              const refIndex = drawableKeys.indexOf(String(point.key));
              return (
                <button
                  key={String(point.key)}
                  type="button"
                  ref={(element) => { pointRefs.current[refIndex] = element; }}
                  data-cf-point="true"
                  className={`cf-point${point.negative ? ' negative' : ''}`}
                  style={{ left: `${point.x}%`, top: `${point.y}%` }}
                  aria-label={pointLabel(point)}
                  aria-pressed={Boolean(selectedNow)}
                  tabIndex={rovingTabIndex(point.key, activePointKey)}
                  title={row.label ?? point.label ?? ''}
                  onClick={() => selectPoint(point.key)}
                  onMouseEnter={() => setHoverKey(String(point.key))}
                  onMouseLeave={() => setHoverKey(null)}
                  onFocus={() => setHoverKey(String(point.key))}
                  onBlur={() => setHoverKey(null)}
                  onKeyDown={(event) => moveSelection(event, point.key)}
                />
              );
            })}
            {isBars && barGeo.bars.map((bar) => {
              if (!bar.hasValue) return null;
              const row = rowsByKey.get(String(bar.key)) ?? {};
              const point = geo.points[bar.index];
              const selectedNow = selectedPoint && String(selectedPoint.key) === String(bar.key);
              const refIndex = drawableKeys.indexOf(String(bar.key));
              const height = Math.max(bar.height ?? 0, 1.2);
              return (
                <button
                  key={String(bar.key)}
                  type="button"
                  ref={(element) => { pointRefs.current[refIndex] = element; }}
                  data-cf-point="true"
                  className={`cf-bar${bar.negative ? ' negative' : ''}`}
                  style={{
                    left: `${bar.barLeft}%`,
                    width: `${bar.width}%`,
                    top: `${bar.negative ? bar.top : Math.min(bar.top, 100 - height)}%`,
                    height: `${height}%`,
                  }}
                  aria-label={pointLabel(point)}
                  aria-pressed={Boolean(selectedNow)}
                  tabIndex={rovingTabIndex(bar.key, activePointKey)}
                  title={row.label ?? bar.label ?? ''}
                  onClick={() => selectPoint(bar.key)}
                  onMouseEnter={() => setHoverKey(String(bar.key))}
                  onMouseLeave={() => setHoverKey(null)}
                  onFocus={() => setHoverKey(String(bar.key))}
                  onBlur={() => setHoverKey(null)}
                  onKeyDown={(event) => moveSelection(event, bar.key)}
                />
              );
            })}
            {geo.points.map((point, index) => {
              if (!showXLabel(index, geo.points.length, width)) return null;
              const row = rowsByKey.get(String(point.key)) ?? {};
              return (
                <span key={`x-${String(point.key)}`} className="cf-xlabel" style={{ left: `${point.x}%` }} aria-hidden="true">
                  {row.label ?? point.label ?? ''}
                </span>
              );
            })}
            {tooltipPoint && tooltipText ? (
              <div
                className="cf-tip"
                role="presentation"
                style={{
                  left: `${Math.min(76, Math.max(24, tooltipPoint.x))}%`,
                  top: `${Math.max(18, hoverBar && hoverPoint && String(hoverBar.key) === String(hoverPoint.key) ? hoverBar.top : tooltipPoint.y)}%`,
                }}
              >
                {tooltipText}
              </div>
            ) : null}
          </div>
        </div>
        {single ? (
          <p className="cf-single-observation">
            Single period · {singleRow?.label ?? drawable[0].label} ·{' '}{singleExact}
          </p>
        ) : null}
        {selectedPoint ? (
          <div className="cf-point-detail" role="status" aria-live="polite">
            <strong>{rowsByKey.get(String(selectedPoint.key))?.label ?? selectedPoint.label}</strong>
            {' · '}
            {pointLabel(selectedPoint)}
            {typeof onDrill === 'function' ? (
              <>
                {' '}
                <button
                  type="button"
                  className="cf-link"
                  onClick={() => onDrill(rowsByKey.get(String(selectedPoint.key)) ?? { key: selectedPoint.key, label: selectedPoint.label })}
                >
                  Open period
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="cf-chart-footer">
          {selectedPoint ? (
            <button type="button" className="cf-control cf-reset" onClick={resetSelection}>Reset</button>
          ) : null}
          {data.note ? <p className="cf-meta">{data.note}</p> : null}
        </div>
        <ChartDataTable
          summary="View exact chart data"
          caption={chartCaption(metaInfo) || 'Trend data'}
          columns={tableColumns}
          rows={tableRows}
          regionLabel={`Exact ${metaInfo.metric || 'trend'} data`}
        />
      </StatePanel>
    </PanelFrame>
  );
}

// CompositionChart: supported part-to-whole ring with guards. Never draws a
// ring for negatives, missing or zero denominators, or unsupported origin /
// order-status slices. Excluded and unresolved categories stay visible outside
// the ring; labels come verbatim from props.
export function CompositionChart({
  model,
  meta,
  title,
  selectedKey,
  onSelect,
  onRetry,
  formatValue = defaultFormatValue,
  formatExact = formatValue,
}) {
  const generatedId = useId();
  const safeId = generatedId.replace(/[^A-Za-z0-9_-]/g, '');
  const titleId = `cf-mix-title-${safeId}`;
  const data = model && typeof model === 'object' ? model : {};
  const format = formatFn(formatValue);
  const formatExactValue = formatFn(formatExact);
  const metaInfo = mergeMeta(data, meta);
  const state = normalizeState(data.state) ?? (data ? 'ready' : 'empty');
  const readyish = state === 'ready' || state === 'partial' || state === 'stale';
  const guard = readyish ? compositionGuard(data) : null;
  const chartTitle = title || data.title || 'Composition';

  if (!readyish) {
    return (
      <PanelFrame titleId={titleId} className={state === 'loading' ? 'cf-aside cf-mix-wait' : 'cf-aside'}>
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state={state} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry} skeleton="panel" />
      </PanelFrame>
    );
  }

  if (!guard || !guard.ok) {
    return (
      <PanelFrame titleId={titleId} className="cf-aside">
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel
          state="unsupported"
          reason={guard?.reason || 'This part-to-whole breakdown is not supported.'}
          hint={data.hint}
          source={data.source}
        />
      </PanelFrame>
    );
  }

  const metaLine = chartCaption(metaInfo);
  const segmentClass = (index) => `cf-ring-seg-${Math.min(index, 2)}`;
  const excludedText = (part) => {
    if (part.value === null || part.value === undefined) return 'No value';
    const formatted = formatterResult(format(part.value, {
      kind: data.kind ?? 'count', iso: data.iso ?? '', measure: metaInfo.metric,
    }));
    return formattedWithIso(formatted, data.iso ?? '', { isoIncluded: data.isoIncluded });
  };
  const tableRows = [
    ...guard.segments.map((segment) => ({
      key: String(segment.key),
      category: segment.label,
      exact: formatterResult(formatExactValue(segment.value, { kind: data.kind ?? 'count', measure: metaInfo.metric })).text,
      share: `${segment.shareLabel}%`,
      included: 'Included in share',
    })),
    ...guard.excluded.map((part) => ({
      key: `note-${String(part.key ?? part.label)}`,
      category: part.label,
      exact: part.value !== null && part.value !== undefined
        ? formatterResult(formatExactValue(part.value, { kind: data.kind ?? 'count', measure: metaInfo.metric })).text
        : 'No value',
      share: 'Not in share',
      included: part.kind === 'unresolved' ? 'Unresolved' : 'Excluded',
    })),
  ];
  const legend = guard.segments.map((segment, index) => {
    const part = guard.segments[index];
    const exact = formattedWithIso(
      formatExactValue(part.value, { kind: data.kind ?? 'count', iso: data.iso ?? '', measure: metaInfo.metric }),
      data.iso ?? '',
      { isoIncluded: data.isoIncluded },
    );
    const aria = `${part.label}: ${exact}, ${part.shareLabel}% of ${data.denominatorLabel || 'denominator'}`;
    const content = (
      <>
        <small><span className={`cf-dot${index === 1 ? ' cf-c2' : index > 1 ? ' cf-c3' : ''}`} aria-hidden="true" /> {part.label}</small>
        <b>{formatterResult(format(part.value, { kind: data.kind ?? 'count', iso: data.iso ?? '', measure: metaInfo.metric })).text} ›</b>
      </>
    );
    const isSelected = selectedKey !== undefined && selectedKey !== null && String(selectedKey) === String(part.key);
    return typeof onSelect === 'function' ? (
      <button
        key={String(part.key)}
        type="button"
        aria-label={aria}
        aria-pressed={isSelected}
        onClick={() => onSelect(part)}
      >
        {content}
      </button>
    ) : (
      <div key={String(part.key)} className="cf-legend-item" role="group" aria-label={aria}>
        {content}
      </div>
    );
  });

  return (
    <PanelFrame titleId={titleId} className="cf-aside">
      <div className="cf-pair">
        <h2 id={titleId}>{chartTitle}</h2>
        {metaInfo.period ? <span className="cf-badge cf-tag">{metaInfo.period}</span> : null}
      </div>
      {data.subtitle ? <div className="cf-sub">{data.subtitle}</div> : null}
      {metaLine ? <p className="cf-meta">{metaLine}</p> : null}
      <StatePanel state={state} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry}>
        <div className="cf-mix">
          <div className="cf-ring">
            <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
              <circle cx="60" cy="60" r="50" fill="none" stroke="var(--cf-chip)" strokeWidth="14" />
              {guard.segments.map((segment, index) => (
                segment.sharePercent > 0 ? (
                  <circle
                    key={String(segment.key)}
                    className={segmentClass(index)}
                    cx="60"
                    cy="60"
                    r="50"
                    fill="none"
                    strokeWidth="14"
                    pathLength="100"
                    strokeDasharray={`${segment.sharePercent} ${Math.max(0, 100 - segment.sharePercent)}`}
                    strokeDashoffset={-segment.startPercent}
                    transform="rotate(-90 60 60)"
                  />
                ) : null
              ))}
            </svg>
            {guard.center ? (
              <div className="cf-center">
                <strong>{guard.center.shareLabel}%</strong>
                <small>{guard.center.label}</small>
              </div>
            ) : null}
          </div>
          <div className="cf-legend">{legend}</div>
        </div>
        <p className="cf-meta">
          {data.denominatorLabel
            ? `Denominator: ${data.denominatorLabel}`
            : `Denominator: ${formatterResult(formatExactValue(data.denominator, { kind: data.kind ?? 'count', measure: metaInfo.metric })).text}`}
        </p>
        {guard.excluded.length > 0 ? (
          <div className="cf-excluded">
            <strong>Not included in the share</strong>
            <ul>
              {guard.excluded.map((part) => (
                <li key={String(part.key ?? part.label)}>
                  {part.label}: {excludedText(part)}
                  {part.kind === 'unresolved' ? ' (Unresolved)' : part.kind === 'excluded' ? ' (Excluded)' : ''}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {data.note ? <p className="cf-meta">{data.note}</p> : null}
        <ChartDataTable
          summary="View composition data"
          caption={metaLine || 'Composition data'}
          columns={[
            { key: 'category', label: 'Category' },
            { key: 'exact', label: 'Exact value', align: 'right' },
            { key: 'share', label: 'Share' },
            { key: 'included', label: 'Treatment' },
          ]}
          rows={tableRows}
          regionLabel="Exact composition data"
        />
      </StatePanel>
    </PanelFrame>
  );
}

function HorizontalBars({
  rows, format, formatExactValue, onSelect, selectedKey, data, dataKind, isoDefault, tableLabel,
}) {
  const geo = seriesBars(rows);
  return (
    <div className="cf-bars">
      {geo.map((bar, index) => {
        const row = rows[index] ?? {};
        const fraction = bar.hasValue ? Math.max(0, Math.min(100, bar.fraction)) : 0;
        const rowIso = row.iso ?? isoDefault ?? '';
        const exactResult = bar.hasValue
          ? formatExactValue(row.value, { kind: row.kind ?? dataKind, iso: rowIso, measure: data.metric })
          : '';
        const exact = bar.hasValue
          ? formatterIso(exactResult, rowIso, { isoIncluded: row.isoIncluded ?? data.isoIncluded })
          : null;
        const visible = bar.hasValue
          ? formatterResult(format(row.value, { kind: row.kind ?? dataKind, iso: rowIso, measure: data.metric })).text
          : (row.stateLabel || 'No data');
        const aria = chartRowAria({
          label: row.label ?? bar.label ?? '',
          exact: bar.hasValue
            ? (exact.isoIncluded ? exact.display : exact.text)
            : visible,
          iso: bar.hasValue && !exact.isoIncluded ? exact.iso : '',
          status: row.status || '',
          detail: row.detail || '',
          unit: data.unit || '',
        });
        const content = (
          <>
            <span className="cf-barlabel">
              {row.label ?? bar.label ?? ''}
              {row.detail ? <small className="cf-muted"> {row.detail}</small> : null}
            </span>
            <span className="cf-bartrack" aria-hidden="true">
              <span className={`cf-barfill${bar.negative ? ' negative' : ''}`} style={{ width: `${fraction}%` }} />
            </span>
            <span className="cf-barvalue">{visible}</span>
          </>
        );
        const selected = selectedKey !== undefined && selectedKey !== null && String(selectedKey) === String(row.key ?? bar.key);
        return typeof onSelect === 'function' ? (
          <button
            key={String(row.key ?? bar.key)}
            type="button"
            className="cf-barrow"
            aria-label={aria}
            aria-pressed={selected}
            onClick={() => onSelect(row)}
          >
            {content}
          </button>
        ) : (
          <div key={String(row.key ?? bar.key)} className="cf-barrow" role="group" aria-label={aria}>
            {content}
          </div>
        );
      })}
      <ChartDataTable
        summary={tableLabel}
        caption={chartCaption(mergeMeta(data, null)) || tableLabel}
        columns={[
          { key: 'label', label: 'Name' },
          { key: 'exact', label: 'Exact value', align: 'right' },
          { key: 'iso', label: 'Currency' },
          { key: 'status', label: 'Status' },
        ]}
        rows={geo.map((bar, index) => {
          const row = rows[index] ?? {};
          const rowIso = row.iso ?? isoDefault ?? '';
          return {
            key: String(row.key ?? bar.key),
            label: row.label ?? bar.label ?? '',
            exact: bar.hasValue
              ? formatterResult(formatExactValue(row.value, { kind: row.kind ?? dataKind, iso: rowIso, measure: data.metric })).text
              : 'No data',
            iso: rowIso,
            status: row.status || row.stateLabel || (bar.hasValue ? 'ready' : 'missing'),
          };
        })}
        regionLabel={`Exact ${data.metric || tableLabel} data`}
      />
    </div>
  );
}

// AgeingChart: ordered buckets exactly as supplied (never re-ordered or
// aggregated) with signed values, exact table and coverage caption.
export function AgeingChart({
  model,
  meta,
  title,
  onSelect,
  onRetry,
  selectedKey,
  formatValue = defaultFormatValue,
  formatExact = formatValue,
}) {
  const generatedId = useId();
  const safeId = generatedId.replace(/[^A-Za-z0-9_-]/g, '');
  const titleId = `cf-ageing-title-${safeId}`;
  const data = model && typeof model === 'object' ? model : {};
  const format = formatFn(formatValue);
  const formatExactValue = formatFn(formatExact);
  const metaInfo = mergeMeta(data, meta);
  const state = normalizeState(data.state) ?? (data ? 'ready' : 'empty');
  const readyish = state === 'ready' || state === 'partial' || state === 'stale';
  const buckets = Array.isArray(data.buckets) ? data.buckets : (Array.isArray(data.rows) ? data.rows : []);
  const kind = data.kind || 'money';
  const iso = data.iso || '';
  const guard = readyish && kind === 'money' ? comparisonGuard(buckets, { kind, iso }) : { ok: true };
  const chartTitle = title || data.title || 'Ageing';
  const hasDrawable = buckets.some((bucket) => typeof bucket?.value === 'string' && bucket.value !== '');

  if (!readyish) {
    return (
      <PanelFrame titleId={titleId}>
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state={state} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry} skeleton="panel" />
      </PanelFrame>
    );
  }

  if (!guard.ok) {
    return (
      <PanelFrame titleId={titleId}>
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state="unsupported" reason={guard.reason} hint={data.hint} source={data.source} />
      </PanelFrame>
    );
  }

  if (!hasDrawable) {
    return (
      <PanelFrame titleId={titleId}>
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state="empty" reason={data.emptyReason || 'No ageing buckets are available for this selection.'} hint={data.hint} source={data.source} />
      </PanelFrame>
    );
  }

  return (
    <PanelFrame titleId={titleId}>
      <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
      <StatePanel state={state} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry}>
        <HorizontalBars
          rows={buckets}
          format={format}
          formatExactValue={formatExactValue}
          onSelect={onSelect}
          selectedKey={selectedKey}
          data={{ ...data, metric: metaInfo.metric, unit: metaInfo.unit }}
          dataKind={kind}
          isoDefault={iso}
          tableLabel="View ageing data"
        />
        {data.note ? <p className="cf-meta">{data.note}</p> : null}
      </StatePanel>
    </PanelFrame>
  );
}

// ComparisonChart: named horizontal comparisons in caller order, one ISO for
// monetary comparisons, rate/detail text supplied by the caller (never derived
// client-side), coverage caption and exact accessible table.
export function ComparisonChart({
  model,
  meta,
  title,
  onSelect,
  onRetry,
  selectedKey,
  formatValue = defaultFormatValue,
  formatExact = formatValue,
}) {
  const generatedId = useId();
  const safeId = generatedId.replace(/[^A-Za-z0-9_-]/g, '');
  const titleId = `cf-compare-title-${safeId}`;
  const data = model && typeof model === 'object' ? model : {};
  const format = formatFn(formatValue);
  const formatExactValue = formatFn(formatExact);
  const metaInfo = mergeMeta(data, meta);
  const state = normalizeState(data.state) ?? (data ? 'ready' : 'empty');
  const readyish = state === 'ready' || state === 'partial' || state === 'stale';
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const kind = data.kind || 'money';
  const iso = data.iso || '';
  const guard = readyish ? comparisonGuard(rows, { kind, iso }) : { ok: true };
  const chartTitle = title || data.title || 'Comparison';
  const hasDrawable = rows.some((row) => typeof row?.value === 'string' && row.value !== '');

  if (!readyish) {
    return (
      <PanelFrame titleId={titleId}>
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state={state} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry} skeleton="panel" />
      </PanelFrame>
    );
  }

  if (!guard.ok) {
    return (
      <PanelFrame titleId={titleId}>
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state="unsupported" reason={guard.reason} hint={data.hint} source={data.source} />
      </PanelFrame>
    );
  }

  if (!hasDrawable) {
    return (
      <PanelFrame titleId={titleId}>
        <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
        <StatePanel state="empty" reason={data.emptyReason || 'No comparable values are available for this selection.'} hint={data.hint} source={data.source} />
      </PanelFrame>
    );
  }

  return (
    <PanelFrame titleId={titleId}>
      <ChartHeader titleId={titleId} title={chartTitle} metaInfo={metaInfo} subtitle={data.subtitle} />
      <StatePanel state={state} reason={data.reason} hint={data.hint} source={data.source} onRetry={onRetry}>
        <HorizontalBars
          rows={rows}
          format={format}
          formatExactValue={formatExactValue}
          onSelect={onSelect}
          selectedKey={selectedKey}
          data={{ ...data, metric: metaInfo.metric, unit: metaInfo.unit }}
          dataKind={kind}
          isoDefault={iso}
          tableLabel="View comparison data"
        />
        {data.note ? <p className="cf-meta">{data.note}</p> : null}
      </StatePanel>
    </PanelFrame>
  );
}
