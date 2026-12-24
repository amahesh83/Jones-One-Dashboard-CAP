// CompanyHierarchy / CompanyTable for the Company First screens.
//
// One accessible table, one DOM order: at wide widths it is the reference
// company table; below 850px CSS container queries turn each row into a
// labelled card from the same markup. Every disclosure is a real button with
// aria-expanded / aria-controls and stable IDs derived from the company key.
// Rows never carry click handlers that swallow child links or buttons.
import { Fragment, useId, useState } from 'react';
import { Icon } from '../ui.jsx';
import { StatePanel } from './primitives.jsx';
import {
  amountAriaLabel, applyVisibleExpansion, authorisedFlagClass, canSortMeasure,
  cellPresentation, cellStateClass, companyIso, companyKey, companyToggleLabel,
  defaultFormatValue, expansionIds, figuresFirst, filterCompanies, formatterIso, normalizeCell,
  normalizeState, permittedCompanyName, safeDomKey, sortCompanyRows, toExpandedSet,
  visibleExpansionState,
} from './model.js';
import { datedText } from '../date-format.js';
import { ShortListToggle, shortList } from '../short-list.jsx';

const FINANCE_COLUMNS = Object.freeze([
  { key: 'invoiced', label: 'Invoiced', monetary: true },
  { key: 'paid', label: 'Paid', monetary: true },
  { key: 'committed', label: 'Committed', monetary: true },
  { key: 'openCommitment', label: 'Open commitment', monetary: true },
]);

const PROCUREMENT_COLUMNS = Object.freeze([
  { key: 'poCount', label: 'PO count', monetary: false },
  { key: 'committed', label: 'Committed', monetary: true },
  { key: 'openCommitment', label: 'Open commitment', monetary: true },
]);

const COVERAGE_LABELS = Object.freeze({
  empty: 'No activity',
  unpublished: 'Not published',
  error: 'Unavailable',
  denied: 'Not available',
  unsupported: 'Not supported',
  truncated: 'Incomplete',
  loading: 'Loading',
});

function resolveColumns(columns, mode) {
  if (Array.isArray(columns) && columns.length > 0) {
    return columns.map((column) => {
      const key = column.key ?? column.id;
      const monetary = typeof column.monetary === 'boolean'
        ? column.monetary
        : column.kind ? column.kind === 'money' : !/count/i.test(String(key));
      return {
        key,
        label: column.label ?? key,
        monetary,
        measure: column.measureId ?? column.measure ?? key,
      };
    });
  }
  return (mode === 'procurement' ? PROCUREMENT_COLUMNS : FINANCE_COLUMNS).slice();
}

function coverageTone(label, explicit) {
  if (explicit === 'good' || explicit === 'warn' || explicit === 'tag') return explicit;
  if (/partial|missing|unpublished|unavailable|not published|not stated|later|pending/i.test(label)) return 'warn';
  if (/complete|reported|ready|available/i.test(label)) return 'good';
  return 'tag';
}

function coverageView(row) {
  const raw = row?.coverage ?? row?.cells?.coverage;
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'string') return { label: raw, tone: coverageTone(raw, row?.coverageTone) };
  if (typeof raw === 'object') {
    const info = normalizeCell(raw);
    if (info.state === 'ready' || info.state === 'partial' || info.state === 'stale') {
      const label = typeof raw.label === 'string' && raw.label
        ? raw.label
        : info.state === 'partial' ? 'Partial' : info.state === 'stale' ? 'Stale' : 'Reported';
      return { label, tone: info.state === 'ready' ? coverageTone(label, raw.tone ?? row?.coverageTone) : 'warn' };
    }
    const label = typeof raw.label === 'string' && raw.label ? raw.label : (COVERAGE_LABELS[info.state] || 'Not stated');
    return { label, tone: 'warn' };
  }
  return null;
}

function isReadyish(state) {
  return state === 'ready' || state === 'partial' || state === 'stale';
}

function MeasureCell({ row, column, code, name, formatValue, formatExact, onRetry }) {
  const raw = row?.cells?.[column.key];
  const info = normalizeCell(raw);
  const iso = info.iso || companyIso(row);
  const presentation = cellPresentation(raw, formatValue, { measure: column.label });

  if (info.state === 'loading') {
    return (
      <span className="cf-cell-state" aria-label={`Loading ${column.label} for ${code}`}>
        <span className="cf-skeleton" style={{ width: '70px' }} aria-hidden="true" />
      </span>
    );
  }
  if (isReadyish(info.state)) {
    const exactText = cellPresentation(raw, formatExact, { measure: column.label }).display;
    const spoken = amountAriaLabel({
      companyCode: code,
      companyName: name,
      measure: column.label,
      exactValue: info.value,
      display: exactText,
      iso,
      status: info.state,
      effectiveDates: info.source?.coverage ?? row?.effectivePeriods,
      country: row?.country ?? '',
      hint: info.hint,
    });
    return (
      <>
        <span aria-hidden="true" title={`${iso ? `${iso} ` : ''}${info.value}`}>{presentation.display}</span>
        <span className="cf-sr">{spoken}</span>
        {presentation.badge ? <span className="cf-cell-flag" aria-hidden="true">{presentation.badge}</span> : null}
      </>
    );
  }
  return (
    <>
      <span className={cellStateClass(info.state)} title={info.reason || undefined}>{presentation.display}</span>
      {isReadyish(info.state) || info.state === 'loading' ? null : (
        <span className="cf-sr">{presentation.spoken}</span>
      )}
      {info.state === 'error' && typeof onRetry === 'function' ? (
        <>
          {' '}
          <button
            type="button"
            className="cf-link"
            aria-label={`Retry ${column.label} for ${code}`}
            onClick={() => onRetry(row, column.key)}
          >
            Retry
          </button>
        </>
      ) : null}
    </>
  );
}

function CompanyDetail({
  row, code, name, periodLabel, detail, metricColumn, formatValue, formatExactValue,
  trendRenderer, onFocus, onDrill,
}) {
  const data = detail && typeof detail === 'object' ? detail : {};
  const primary = normalizeCell(row?.cells?.[metricColumn?.key]);
  const unpublished = row?.published === false || primary.state === 'unpublished' || data.published === false;
  const period = data.periodLabel ?? row?.periodLabel ?? periodLabel ?? '';
  const heading = [name || code, period].filter(Boolean).join(' · ');
  const periods = data.effectivePeriods ?? row?.effectivePeriods;
  const status = data.status ?? row?.status;
  const breakdown = Array.isArray(data.breakdown) ? data.breakdown : [];
  const kpis = Array.isArray(data.kpis) ? data.kpis : [];
  const trend = data.trend && typeof data.trend === 'object' ? data.trend : null;
  const trendModel = data.trendModel && typeof data.trendModel === 'object' ? data.trendModel : null;
  const formatItem = (item, fallbackIso = companyIso(row)) => {
    if (item.value === null || item.value === undefined) return item.stateLabel || 'No value';
    const iso = item.iso ?? fallbackIso ?? '';
    return formatterIso(
      formatExactValue(item.value, { kind: item.kind ?? 'money', iso, measure: item.label }),
      iso,
      { isoIncluded: item.isoIncluded ?? data.isoIncluded },
    ).display;
  };
  const actions = [];

  if (typeof onFocus === 'function') {
    actions.push(
      <button key="focus" type="button" className="cf-link" aria-label={`Focus chart on ${code}${name ? ` ${name}` : ''}`} onClick={() => onFocus(code, row)}>
        Focus chart
      </button>,
    );
  }
  if (typeof onDrill === 'function' && !unpublished) {
    actions.push(
      <button key="report" type="button" className="cf-link" aria-label={`View report for ${code}${name ? ` ${name}` : ''}`} onClick={() => onDrill({ ...(row?.drill && typeof row.drill === 'object' ? row.drill : {}), company: code })}>
        View report <Icon name="right" />
      </button>,
    );
  }

  const message = data.message
    || (unpublished ? `No publication for ${code}. No amount has been assumed.` : '');
  const items = [...kpis];
  if (trend) items.push(trend);

  return (
    <>
      <div className="cf-pair cf-inside-head">
        <h3>{datedText(heading)}</h3>
        {actions.length > 0 ? <div className="cf-row cf-wrap">{actions}</div> : null}
      </div>
      {periods || status ? (
        <div className="cf-periods">
          {periods ? (
            <span>
              <strong>Effective periods:</strong>{' '}
              {datedText(Array.isArray(periods) ? periods.join(' · ') : String(periods))}
            </span>
          ) : null}
          {status ? <span><strong>Status:</strong> {String(status)}</span> : null}
        </div>
      ) : null}
      {message ? <p className="cf-meta">{message}</p> : null}
      {breakdown.length > 0 ? (
        <div className="cf-breakdown" aria-label={`Breakdown for ${code}${name ? ` ${name}` : ''}`}>
          {breakdown.map((item, index) => (
            <div key={String(item.key ?? item.label ?? index)}>
              <span>{item.label ?? ''}</span>
              <b>{formatItem(item)}</b>
            </div>
          ))}
        </div>
      ) : null}
      {trendModel && typeof trendRenderer === 'function' ? (
        <div
          className="cf-detail-trend"
          role="region"
          aria-label={`Trend for ${code}${name ? ` ${name}` : ''}`}
        >
          {trendRenderer(trendModel, {
            row,
            code,
            name,
            periodLabel: period,
            formatValue,
            formatExact: formatExactValue,
          })}
        </div>
      ) : null}
      {items.length > 0 ? (
        <div className="cf-mini">
          {items.map((item, index) => (
            <div key={String(item.key ?? item.label ?? index)} className="cf-mini-item">
              <small>{item.label ?? ''}</small>
              <b>{formatItem(item)}</b>
              {item.detail ? <div className="cf-meta">{item.detail}</div> : null}
            </div>
          ))}
        </div>
      ) : null}
      {data.note ? <p className="cf-meta">{data.note}</p> : null}
      {data.limitation ? <p className="cf-meta">Limitation: {data.limitation}</p> : null}
    </>
  );
}

export function CompanyHierarchy({
  // AUD-47: the dates each measure column covers, by column key.
  columnPeriods = {},
  rows = [],
  mode = 'finance',
  columns,
  expanded,
  onToggle,
  onToggleAll,
  query,
  onQueryChange,
  sort,
  onSortChange,
  focus,
  onFocus,
  onDrill,
  onRetry,
  state = 'ready',
  reason = '',
  hint = '',
  source = null,
  formatValue = defaultFormatValue,
  formatExact = formatValue,
  detailRenderer,
  trendRenderer,
  idPrefix = 'cf',
  title,
  subtitle,
  periodLabel,
  footnote,
  notesLabel = 'Currency & data notes',
  onCurrencyNotes,
  emptyReason,
  className = '',
  // Home shows the first few companies until asked for all of them.
  shortened = false,
  showAll,
  onShowAllChange,
  waitRows,
}) {
  const generatedId = useId();
  const titleId = `cf-table-title-${generatedId.replace(/[^A-Za-z0-9_-]/g, '')}`;
  const [innerQuery, setInnerQuery] = useState('');
  const [innerExpanded, setInnerExpanded] = useState(() => new Set());
  const [innerSort, setInnerSort] = useState(null);
  const [innerShowAll, setInnerShowAll] = useState(false);
  const allShown = showAll ?? innerShowAll;
  const changeShowAll = onShowAllChange ?? setInnerShowAll;

  const format = typeof formatValue === 'function' ? formatValue : defaultFormatValue;
  const formatExactValue = typeof formatExact === 'function' ? formatExact : defaultFormatValue;
  const measureColumns = resolveColumns(columns, mode);
  const list = Array.isArray(rows) ? rows : [];
  const tableState = normalizeState(state) ?? 'ready';
  const activeQuery = query !== undefined ? query : innerQuery;
  const expandedSet = expanded !== undefined ? toExpandedSet(expanded) : innerExpanded;
  const activeSort = sort !== undefined ? sort : innerSort;
  const chartTitle = title || (mode === 'procurement' ? 'Purchase commitments' : 'Company breakdown');
  const chartSubtitle = subtitle ?? 'Expand a company for details. Amounts in company currency.';
  const allSameIso = canSortMeasure(list, { monetary: true });
  const activeColumn = activeSort && typeof activeSort.key === 'string'
    ? measureColumns.find((column) => column.key === activeSort.key) ?? null
    : null;
  const sortAllowed = Boolean(activeColumn && (!activeColumn.monetary || allSameIso));
  const effectiveSort = sortAllowed ? activeSort : null;
  const filtered = filterCompanies(list, activeQuery);
  const ordered = effectiveSort
    ? sortCompanyRows(filtered, effectiveSort, { measureIsMonetary: activeColumn.monetary })
    : figuresFirst(filtered);
  const shown = shortened && !allShown ? shortList(ordered, (row) => Boolean(focus) && companyKey(row) === String(focus)) : ordered;
  const expansion = visibleExpansionState(shown, expandedSet);

  const setQuery = (value) => {
    if (query === undefined) setInnerQuery(value);
    if (typeof onQueryChange === 'function') onQueryChange(value);
  };
  const toggleRow = (code) => {
    const key = String(code);
    const next = !expandedSet.has(key);
    if (expanded === undefined) {
      setInnerExpanded((previous) => {
        const copy = new Set(previous);
        if (next) copy.add(key);
        else copy.delete(key);
        return copy;
      });
    }
    if (typeof onToggle === 'function') onToggle(key, next);
  };
  const toggleAll = () => {
    if (expansion.disabled) return;
    const { codes, nextExpanded } = expansion;
    if (expanded === undefined) {
      setInnerExpanded((previous) => applyVisibleExpansion(previous, codes, nextExpanded));
    }
    if (typeof onToggleAll === 'function') onToggleAll(codes, nextExpanded);
    else if (typeof onToggle === 'function') {
      for (const code of codes) onToggle(code, nextExpanded);
    }
  };
  const changeSort = (key) => {
    const next = activeSort && activeSort.key === key
      ? { key, direction: activeSort.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: 'asc' };
    if (sort === undefined) setInnerSort(next);
    if (typeof onSortChange === 'function') onSortChange(next);
  };
  const scrollTableKeys = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.currentTarget.scrollWidth <= event.currentTarget.clientWidth) return;
    event.preventDefault();
    event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1)
      * Math.round(event.currentTarget.clientWidth * 0.8);
  };

  const header = (
    <div className="cf-pair cf-tablehead">
      <div>
        <h2 id={titleId}>{chartTitle}</h2>
        {chartSubtitle ? <div className="cf-sub">{chartSubtitle}</div> : null}
      </div>
      {isReadyish(tableState) ? (
        <div className="cf-row cf-wrap">
          <div className="cf-search">
            <Icon name="search" className="cf-ico" />
            <input
              type="search"
              aria-label="Find company"
              placeholder="Find a company"
              value={activeQuery}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="cf-control"
            disabled={expansion.disabled}
            aria-label={expansion.ariaLabel}
            onClick={toggleAll}
          >
            {expansion.label}
          </button>
        </div>
      ) : null}
    </div>
  );

  if (!isReadyish(tableState)) {
    return (
      <section className={`cf-panel${className ? ` ${className}` : ''}`} aria-labelledby={titleId}>
        {header}
        <div className="cf-pad">
          <StatePanel
            state={tableState}
            reason={reason}
            hint={hint}
            source={source}
            onRetry={onRetry}
            skeleton="row"
          />
        </div>
      </section>
    );
  }

  const footer = footnote || typeof onCurrencyNotes === 'function' ? (
    <div className="cf-pair cf-foot">
      <span>{footnote || ''}</span>
      {typeof onCurrencyNotes === 'function' ? (
        <button type="button" className="cf-link" onClick={onCurrencyNotes}>{notesLabel}</button>
      ) : null}
    </div>
  ) : null;

  const tableBody = ordered.length === 0 ? (
    <div className="cf-empty-table" role="status">
      {list.length === 0
        ? (emptyReason || 'No companies are in the current selection.')
        : (
          <>
            No matching companies.{' '}
            <button type="button" className="cf-link" onClick={() => setQuery('')}>Clear search</button>
          </>
        )}
    </div>
  ) : (
    <div
      className="cf-scroll"
      role="region"
      aria-label={`${chartTitle} table`}
      tabIndex={0}
      onKeyDown={scrollTableKeys}
    >
      <table className="cf-company-table">
        <caption className="cf-sr">{chartTitle}</caption>
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col">Currency</th>
            {measureColumns.map((column) => {
              const sortable = !column.monetary || allSameIso;
              const isActive = Boolean(effectiveSort && effectiveSort.key === column.key);
              const direction = isActive ? effectiveSort.direction : null;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={isActive ? (direction === 'desc' ? 'descending' : 'ascending') : (sortable ? 'none' : undefined)}
                >
                  {sortable ? (
                    <button
                      type="button"
                      className="cf-sort"
                      aria-label={`Sort by ${column.label}${isActive ? (direction === 'asc' ? ', currently ascending' : ', currently descending') : ''}`}
                      onClick={() => changeSort(column.key)}
                    >
                      {column.label} <span aria-hidden="true">{isActive ? (direction === 'desc' ? '↓' : '↑') : '↕'}</span>
                    </button>
                  ) : column.label}
                  {columnPeriods[column.key] ? <small className="cf-period">{datedText(columnPeriods[column.key])}</small> : null}
                </th>
              );
            })}
            <th scope="col">Coverage</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => {
            const code = companyKey(row);
            const name = permittedCompanyName(row);
            const iso = companyIso(row);
            const ids = expansionIds(code, idPrefix);
            const opened = expandedSet.has(code);
            const flagClass = authorisedFlagClass(row);
            const cover = coverageView(row);
            const helpers = {
              code,
              name,
              expanded: opened,
              toggleId: ids.toggleId,
              detailId: ids.detailId,
              formatValue: format,
              formatExact: formatExactValue,
              detailRenderer,
              trendRenderer,
              onFocus,
              onDrill,
              periodLabel,
            };
            return (
              <Fragment key={code || safeDomKey(row?.key)}>
                <tr className={`cf-co${opened ? ' opened' : ''}${focus && String(focus) === code ? ' cf-focused' : ''}`}>
                  <td data-label="Company">
                    <button
                      type="button"
                      className="cf-toggle"
                      id={ids.toggleId}
                      aria-expanded={opened}
                      aria-controls={opened ? ids.detailId : undefined}
                      aria-label={companyToggleLabel(row, opened)}
                      onClick={() => toggleRow(code)}
                    >
                      <Icon name={opened ? 'down' : 'right'} className="cf-ico" />
                      {flagClass ? <span className={`cf-flag ${flagClass}`} aria-hidden="true" /> : null}
                      <span>
                        <span className="cf-code">{code}</span>
                        {name ? <span className="cf-name"> {name}</span> : null}
                      </span>
                    </button>
                  </td>
                  <td data-label="Currency">
                    {iso ? <span className="cf-unit">{iso}</span> : <span className="cf-muted">—</span>}
                  </td>
                  {measureColumns.map((column) => (
                    <td key={column.key} data-label={columnPeriods[column.key] ? `${column.label} · ${datedText(columnPeriods[column.key])}` : column.label} className="cf-amount">
                      <MeasureCell
                        row={row}
                        column={column}
                        code={code}
                        name={name}
                        formatValue={format}
                        formatExact={formatExactValue}
                        onRetry={onRetry}
                      />
                    </td>
                  ))}
                  <td data-label="Coverage">
                    {cover ? (
                      <span className={`cf-badge cf-${cover.tone}`}>{datedText(cover.label)}</span>
                    ) : (
                      <span className="cf-muted">Not stated</span>
                    )}
                  </td>
                </tr>
                {opened ? (
                  <tr className="cf-child">
                    <td colSpan={measureColumns.length + 3}>
                      <div
                        className="cf-inside"
                        id={ids.detailId}
                        role="region"
                        aria-label={`Details for ${code}${name ? ` ${name}` : ''}`}
                      >
                        {typeof detailRenderer === 'function'
                          ? detailRenderer(row, helpers)
                          : (
                            <CompanyDetail
                              row={row}
                              code={code}
                              name={name}
                              periodLabel={periodLabel}
                              detail={row?.detail}
                              metricColumn={measureColumns[0]}
                              formatValue={format}
                              formatExactValue={formatExactValue}
                              trendRenderer={trendRenderer}
                              onFocus={onFocus}
                              onDrill={onDrill}
                            />
                          )}
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <section className={`cf-panel${shortened ? ' cf-short' : ''}${className ? ` ${className}` : ''}`} aria-labelledby={titleId}
      style={waitRows ? { '--cf-wait-rows': waitRows } : undefined}>
      {header}
      <StatePanel state={tableState} reason={reason} hint={hint} source={source} onRetry={onRetry}>
        {tableBody}
        {shortened && <ShortListToggle total={ordered.length} expanded={allShown} onChange={changeShowAll} />}
      </StatePanel>
      {footer}
    </section>
  );
}

export const CompanyTable = CompanyHierarchy;
export default CompanyHierarchy;
