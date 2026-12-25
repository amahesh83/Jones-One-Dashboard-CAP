// Accessible Home invoice-trend chart primitive.
//
// HomeChart({ rows, mode = 'line', currency, onOpen, emptyReason })
//   rows: ordered [{ key, label, value, currency }]; value is an exact decimal
//         string, or null for a missing month (a gap, never zero).
//   mode: 'line' or 'bars'.
//   onOpen(row): drill callback for points, bars and the exact-amount table.
//   emptyReason: shown when there are no rows (or no drawable value at all).
//
// Presentation only: the SVG (grid lines, zero baseline, line runs) is
// aria-hidden; every point, bar and table row action is a real <button>.
// Money is never summed, converted or rounded here. The only arithmetic is
// BigInt geometry in home-chart.js, which never changes a displayed amount.
import {
  axisTicks,
  barGeometry,
  compactTickLabel,
  hasDrawableValues,
  hasValue,
  lineSegments,
  monthLabels,
  pointAriaLabel,
  pointPositions,
} from './home-chart.js';

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1)
    * Math.round(event.currentTarget.clientWidth * 0.8);
}

const STYLES = `
.home-chart { min-width: 0; color: var(--text); font-size: 12px; }
.home-chart-body { display: grid; grid-template-columns: max-content minmax(0, 1fr); grid-template-rows: 200px auto; column-gap: var(--s2, 8px); row-gap: 4px; align-items: stretch; }
.home-chart-y-axis { grid-column: 1; grid-row: 1; position: relative; min-width: 48px; }
.home-chart-tick { position: absolute; right: 0; transform: translateY(-50%); color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; font-feature-settings: 'tnum' 1; white-space: nowrap; }
.home-chart-plot { grid-column: 2; grid-row: 1; position: relative; min-width: 0; border: 1px solid var(--line, var(--border)); border-radius: var(--r-sm, 12px); background: var(--surface-soft, var(--bg2)); }
.home-chart-svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.home-chart-grid-line { stroke: var(--line, var(--border)); stroke-width: 1; stroke-dasharray: 3 3; }
.home-chart-zero-line { stroke: var(--line-strong, var(--border2)); stroke-width: 1.5; }
.home-chart-line { stroke: var(--accent); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.home-chart-point { position: absolute; z-index: 1; width: 16px; height: 16px; padding: 0; border: 2px solid var(--accent); border-radius: 50%; background: var(--surface, var(--panel-solid)); transform: translate(-50%, -50%); cursor: pointer; }
.home-chart-point:hover { background: var(--accent-soft); }
.home-chart-point.negative { border-color: var(--warn); }
.home-chart-bar { position: absolute; z-index: 1; padding: 0; border: 0; border-radius: 3px 3px 0 0; background: var(--accent); cursor: pointer; }
.home-chart-bar:hover { background: var(--accent-strong, var(--accent2)); }
.home-chart-bar.negative { border-radius: 0 0 3px 3px; background: var(--warn); }
.home-chart-point:focus-visible, .home-chart-bar:focus-visible, .home-chart-open:focus-visible, .home-chart-details summary:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; z-index: 3; }
.home-chart-x-axis { grid-column: 2; grid-row: 2; position: relative; height: 20px; }
.home-chart-x-axis.dense { height: 42px; }
.home-chart-month { position: absolute; top: 2px; transform: translateX(-50%); color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; font-feature-settings: 'tnum' 1; white-space: nowrap; }
.home-chart-x-axis.dense .home-chart-month { top: 6px; transform: translateX(-50%) rotate(-40deg); transform-origin: top center; }
.home-chart-empty { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.home-chart-details { margin-top: var(--s3, 12px); font-size: 12px; }
.home-chart-details summary { width: max-content; min-height: 24px; color: var(--muted); font-weight: 600; cursor: pointer; }
.home-chart-details summary:hover { color: var(--text); }
.home-chart-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; margin-top: var(--s2, 8px); }
.home-chart-table-wrap:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.home-chart-table { width: 100%; min-width: 320px; border-collapse: collapse; font-size: 12px; }
.home-chart-table th, .home-chart-table td { padding: 6px 8px; border-bottom: 1px solid var(--line, var(--border)); text-align: left; white-space: nowrap; }
.home-chart-table thead th { color: var(--muted); font-size: 12px; font-weight: 700; }
.home-chart-table tbody th { font-weight: 600; font-variant-numeric: tabular-nums; font-feature-settings: 'tnum' 1; }
.home-chart-table .home-chart-amount { text-align: right; font-variant-numeric: tabular-nums; font-feature-settings: 'tnum' 1; }
.home-chart-open { min-height: 28px; padding: 0 9px; border: 1px solid var(--line-strong, var(--border2)); border-radius: 8px; background: var(--surface, var(--panel-solid)); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.home-chart-open:hover { border-color: var(--accent); }
@media (max-width: 680px) {
  .home-chart-body { grid-template-rows: 160px auto; }
  .home-chart-tick, .home-chart-month { font-size: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .home-chart, .home-chart *, .home-chart *::before, .home-chart *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}
@media (forced-colors: active) {
  .home-chart-plot { border: 1px solid CanvasText; background: Canvas; }
  .home-chart-grid-line, .home-chart-zero-line { stroke: CanvasText; }
  .home-chart-line { stroke: CanvasText; }
  .home-chart-tick, .home-chart-month, .home-chart-details summary, .home-chart-empty { color: CanvasText; }
  .home-chart-point { border-color: ButtonText; background: ButtonFace; }
  .home-chart-point.negative { border-color: Mark; }
  .home-chart-bar { background: ButtonText; }
  .home-chart-bar.negative { background: Mark; }
  .home-chart-open { border: 1px solid ButtonText; background: ButtonFace; color: ButtonText; }
  .home-chart-point:focus-visible, .home-chart-bar:focus-visible, .home-chart-open:focus-visible, .home-chart-details summary:focus-visible, .home-chart-table-wrap:focus-visible { outline: 3px solid Highlight; outline-offset: 3px; }
}
`;

export function HomeChart({ rows, mode = 'line', currency, onOpen, emptyReason }) {
  const list = Array.isArray(rows) ? rows : [];
  const emptyText = emptyReason || 'No chart amounts returned.';
  if (list.length === 0 || !hasDrawableValues(list)) {
    return (
      <div className="home-chart">
        <style>{STYLES}</style>
        <p role="status" className="home-chart-empty">{emptyText}</p>
      </div>
    );
  }

  const isBars = mode === 'bars';
  const ticks = axisTicks(list);
  const points = pointPositions(list);
  const bars = barGeometry(list);
  const labels = monthLabels(list);
  const segments = lineSegments(points);
  const open = (row) => { if (typeof onOpen === 'function') onOpen(row); };
  const currencyOf = (row) => row?.currency ?? currency ?? '';
  const tickEntries = [['max', ticks.max], ['half', ticks.half], ['zero', ticks.zero]];

  return (
    <>
      <style>{STYLES}</style>
      <div className="home-chart" data-mode={isBars ? 'bars' : 'line'}>
        <div className="home-chart-body">
          <div className="home-chart-y-axis">
            {tickEntries.map(([tickKey, tick]) => (
              <span key={tickKey} className={`home-chart-tick ${tickKey}`}
                style={{ top: `${tick.y}%` }} title={`Exact axis value: ${tick.label}`}>
                {compactTickLabel(tick.label)}
              </span>
            ))}
          </div>
          <div className="home-chart-plot">
            <svg className="home-chart-svg" viewBox="0 0 100 100" preserveAspectRatio="none"
              aria-hidden="true" focusable="false">
              <line className="home-chart-grid-line" x1="0" x2="100"
                y1={ticks.max.y} y2={ticks.max.y} vectorEffect="non-scaling-stroke" />
              <line className="home-chart-grid-line" x1="0" x2="100"
                y1={ticks.half.y} y2={ticks.half.y} vectorEffect="non-scaling-stroke" />
              <line className="home-chart-zero-line" x1="0" x2="100"
                y1={ticks.zero.y} y2={ticks.zero.y} vectorEffect="non-scaling-stroke" />
              {!isBars && segments.map((segment, index) => (
                <polyline key={`segment-${index}`} className="home-chart-line" fill="none"
                  vectorEffect="non-scaling-stroke"
                  points={segment.map((point) => `${point.x},${point.y}`).join(' ')} />
              ))}
            </svg>
            {!isBars && points.map((point) => {
              if (!point.hasValue) return null;
              const row = list[point.index];
              return (
                <button type="button" key={point.key}
                  className={`home-chart-point${point.negative ? ' negative' : ''}`}
                  style={{ left: `${point.x}%`, top: `${point.y}%` }}
                  aria-label={pointAriaLabel(row, currency)}
                  onClick={() => open(row)} />
              );
            })}
            {isBars && bars.map((bar) => {
              if (!bar.hasValue) return null;
              const row = list[bar.index];
              return (
                <button type="button" key={bar.key}
                  className={`home-chart-bar${bar.negative ? ' negative' : ''}`}
                  style={{
                    left: `${bar.x}%`, top: `${bar.y}%`,
                    width: `${bar.width}%`, height: `${bar.height}%`,
                  }}
                  aria-label={pointAriaLabel(row, currency)}
                  onClick={() => open(row)} />
              );
            })}
          </div>
          <div className={`home-chart-x-axis${labels.length > 8 ? ' dense' : ''}`}>
            {labels.map((item) => (
              <span key={item.key} className="home-chart-month" style={{ left: `${item.x}%` }}>
                {item.label}
              </span>
            ))}
          </div>
        </div>
        <details className="home-chart-details">
          <summary>View exact chart amounts</summary>
          <div className="home-chart-table-wrap" role="region" aria-label="Exact invoice trend rows" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
            <table className="home-chart-table">
              <caption className="visually-hidden">Exact invoice amounts by month as returned</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col" className="home-chart-amount">Exact amount</th>
                  <th scope="col">Currency</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {list.map((row, index) => {
                  const key = row?.key ?? String(index);
                  const exists = Boolean(row) && hasValue(row.value);
                  return (
                    <tr key={key}>
                      <th scope="row">{row?.label ?? ''}</th>
                      <td className="home-chart-amount">{exists ? row.value : '—'}</td>
                      <td>{currencyOf(row)}</td>
                      <td>
                        {exists
                          ? (
                            <button type="button" className="home-chart-open"
                              aria-label={pointAriaLabel(row, currency)}
                              onClick={() => open(row)}>Open</button>
                          )
                          : <span>Gap</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </>
  );
}

export default HomeChart;
