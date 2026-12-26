// Dialogs and drawers shared by Overview and Compare companies: thresholds,
// currency help, month detail, publication coverage, company detail and display
// settings. Every dialog uses the native modal shell for focus trap, Escape and
// focus return. Copy describes illustration defaults and honest unavailable
// states, never fabricated figures.
import { JoDialog, Segmented, CompanyIdentity } from './compare-common.jsx';
import {
  THRESHOLDS, basisLabel, canonicalCodes, compareNumberPreferences, figureOfRows, eurFigureOfRows,
  coverageGapText, eurRefusalReason, eurRowsForCompany, formatCountDisplay, formatRateDisplay, invoiceCounts,
  isUnpublishedError, isVersionError, measureCoverage, originLabel, ratioPercent,
  rowsForCompany, splitNotPublished,
} from './compare-model.js';
import { EurAmount } from './eur-parts.jsx';
import { datedText } from './date-format.js';
import { savedNumberFormat } from './number-format.js';

export function ThresholdsDialog({ onClose }) {
  const explain = (label, value) => (
    <div className="jo-field"><span className="jo-muted">{label}</span><b>{value}</b></div>
  );
  return (
    <JoDialog title="How to read the indicators" onClose={onClose}>
      {explain('Overdue orders', 'Overdue ÷ all orders')}
      {explain('Invoices without PO', 'No-PO invoice lines ÷ all invoice lines')}
      {explain('Margin change', 'Forecast margin minus budget margin, in percentage points')}
      <p className="jo-space">
        Review thresholds shown on this dashboard are illustrations only: {THRESHOLDS.overduePct}% overdue,
        {' '}{THRESHOLDS.directPct}% direct invoices and a decline of at least {THRESHOLDS.marginPp} percentage points
        in project margin. They are not approved policy or evidence of financial risk. Direct invoices may be
        legitimate and are not classified as errors simply because they lack a PO.
      </p>
      <p className="jo-space jo-muted">
        Orders use document dates and invoices use posting dates; snapshots use their own as-of date. A dash means
        the figure is unavailable or there is no denominator; it is never zero. Current services do not publish
        overdue order status or project forecasts, so those columns show an explicit unavailable state.
      </p>
      <p className="jo-space jo-muted">
        Rates use the correct numerator and denominator over the same published population and are never averaged
        across companies. The Invoiced summary returns invoice posting-line counts, so “Invoiced without PO” counts
        invoice lines and names that grain in every table. The top supplier figure is a PO count share of that
        company’s eligible PO headers, never a spend share; incompatible versions, missing totals or a share above
        100% show the supplier PO count only with a reason.
      </p>
    </JoDialog>
  );
}

export function CurrencyHelpDialog({ onClose, onOpenCoverage, eur = false }) {
  const pair = (label, value) => (
    <div className="jo-field"><span className="jo-muted">{label}</span><b>{value}</b></div>
  );
  return (
    <JoDialog
      title="Which currency am I seeing?"
      onClose={onClose}
      footer={(
        <>
          {onOpenCoverage && (
            <button type="button" className="jo-textbtn" onClick={() => { onClose?.(); onOpenCoverage(); }}>
              Review company coverage
            </button>
          )}
          <button type="button" className="jo-btn primary" onClick={onClose}>Done</button>
        </>
      )}
    >
      <p className="jo-space">
        Each company reports in its own company code currency. Group currency EUR is converted and totalled by
        the server at the rate type set by an administrator; the browser never converts or adds amounts.
        Missing rates are shown as Incomplete, never as zero or one.
      </p>
      {pair('One company', eur
        ? 'Group EUR amounts returned by the server'
        : 'Local amounts in that company’s currency')}
      {pair('Same currency', eur
        ? 'All selected companies on one EUR scale, with the server’s total and state'
        : 'Separate reported amounts; no group total or contribution share is published, so none is calculated here')}
      {pair('Mixed currencies', eur
        ? 'All selected companies on one EUR scale; no separate groups per currency'
        : 'Separate amounts by currency and company')}
      {pair('Group EUR', 'Available on Compare and the reports that show it. Simple sum of the companies; trade between group companies is not removed.')}
      {pair('Document currency', 'Available only inside supported reports')}
      <p className="jo-space jo-muted">
        Invoiced includes all published origins for the posting period. Committed uses PO document dates. Open
        commitment is a date-free service snapshot, not calculated here as “PO minus invoices”. No intercompany
        eliminations are assumed. Unpublished amounts are excluded and a reported zero remains zero.
      </p>
    </JoDialog>
  );
}

export function MonthDetailDialog({
  row, model, drill, singleCompanyCode, onClose,
}) {
  if (!row) return null;
  const count = row.value ?? '—';
  const title = `${row.label}`;
  return (
    <JoDialog
      title={title}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="jo-btn" onClick={onClose}>Close</button>
          {drill?.ok ? (
            <a className="jo-btn primary" href={drill.hash} onClick={onClose}>Inspect invoice rows</a>
          ) : null}
        </>
      )}
    >
      <div className="jo-field">
        <span className="jo-muted">{model?.seriesLabel ?? 'Invoice lines'}</span>
        <b>{count} invoice posting {count === '1' ? 'line' : 'lines'}</b>
      </div>
      <div className="jo-field">
        <span className="jo-muted">Basis</span>
        <b>{basisLabel(model?.basis)}</b>
      </div>
      <div className="jo-field">
        <span className="jo-muted">Currency view</span>
        <b>{model?.currency && model.currency !== 'UNSPECIFIED' ? model.currency : 'All selected currencies (counts only)'}</b>
      </div>
      {singleCompanyCode && (
        <div className="jo-field"><span className="jo-muted">Company</span><b>{singleCompanyCode}</b></div>
      )}
      <div className="jo-field">
        <span className="jo-muted">Fiscal periods version</span>
        <b>{model?.version ?? 'unavailable'}</b>
      </div>
      {row.companies?.length > 0 && (
        <p className="jo-space jo-muted">Included reporting companies: {row.companies.join(', ')}.</p>
      )}
      {model?.mode === 'volume' && (
        <p className="jo-space jo-muted">
          Monthly placed-order counts are not published by the current services; no order count is invented from
          annual PO counts. Purchases from the PO counts report use service coverage dates, not this month.
        </p>
      )}
      {model?.mode === 'exceptions' && (
        <p className="jo-space jo-muted">
          Overdue order status is not published by the current services. This month shows published invoice lines
          without a PO; a direct invoice may be legitimate and is not automatically an error.
        </p>
      )}
      {drill && !drill.ok && <p role="status" className="jo-state jo-error jo-space">{drill.reason}</p>}
      {drill?.ok && (
        <p className="jo-space jo-muted">
          Opening Invoiced rows carries this exact month and the same authorised company selection. The report then
          applies its own version pin and posting-date filter.
        </p>
      )}
    </JoDialog>
  );
}

export function DisplaySettingsDialog({
  exact, onExactChange, chartMode, onChartModeChange, onClose,
}) {
  return (
    <JoDialog
      title="Display settings"
      onClose={onClose}
      footer={<button type="button" className="jo-btn primary" onClick={onClose}>Done</button>}
    >
      <div className="jo-field jo-between">
        <span>Amounts</span>
        <Segmented
          label="Amount display"
          options={[{ value: 'compact', label: 'Compact' }, { value: 'exact', label: 'Exact' }]}
          value={exact ? 'exact' : 'compact'}
          onChange={(value) => onExactChange?.(value === 'exact')}
        />
      </div>
      <div className="jo-field jo-between">
        <span>Activity chart</span>
        <Segmented
          label="Activity chart type"
          options={[{ value: 'line', label: 'Line' }, { value: 'bars', label: 'Bars' }]}
          value={chartMode}
          onChange={(value) => onChartModeChange?.(value)}
        />
      </div>
      <div className="jo-field">
        <h3>Company code currency</h3>
        <p className="jo-muted">
          Group EUR is converted and totalled by the server at the administrator’s rate type where a screen
          offers it. Document currency is available inside supported reports. Display settings change
          presentation only, never scope or values.
        </p>
      </div>
    </JoDialog>
  );
}

function sourceState(state) {
  if (!state) return { label: 'Not checked', tone: 'muted' };
  if (state.loading) return { label: 'Loading…', tone: 'muted' };
  if (state.error) {
    const refused = eurRefusalReason(state.error);
    if (refused) return { label: refused, tone: 'warn' };
    if (isUnpublishedError(state.error)) return { label: 'Not published', tone: 'warn' };
    if (isVersionError(state.error)) return { label: 'Version changed', tone: 'warn' };
    return { label: 'Unavailable', tone: 'warn' };
  }
  const data = state.data;
  if (!data) return { label: 'Unknown', tone: 'muted' };
  if (data.version === null || data.version === undefined) return { label: 'Version unavailable', tone: 'warn' };
  if (data.readiness === 'wrong-period') return { label: 'Outside published period', tone: 'warn' };
  if (data.readiness === 'partial') return { label: 'Partial coverage', tone: 'warn' };
  if (data.readiness === 'no-data') return { label: 'No activity', tone: 'muted' };
  return { label: 'Published', tone: 'good' };
}

function coverageTextFor(data, noDates) {
  if (!data) return '—';
  const version = data.version ?? 'unknown';
  if (noDates) return `Version ${version} · no date range applies`;
  const coverage = data.covered_from && data.covered_to
    ? `${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : 'coverage unavailable';
  return `Version ${version} · Coverage ${coverage}`;
}

export function CoverageDialog({
  companies, states, poCompanies, fiscal, focusCode = null, onClose, onOpenScope,
}) {
  const list = focusCode ? companies.filter((company) => company.code === focusCode) : companies;
  const sources = [
    ['Invoiced', states.invoiced, false],
    ['Paid', states.paid, false],
    ['Committed', states.committed, false],
    ['Open commitment', states.open, true],
  ];
  return (
    <JoDialog
      title="Publication coverage"
      onClose={onClose}
      className="jo-dialog-wide"
      footer={(
        <>
          <button type="button" className="jo-textbtn" onClick={() => { onClose?.(); onOpenScope?.(); }}>
            Change companies
          </button>
          <button type="button" className="jo-btn" onClick={onClose}>Close</button>
        </>
      )}
    >
      <p className="jo-muted">
        Each measure is published separately; there is no shared cross-service snapshot. A published zero is not
        missing data. Only your selected, authorised companies are listed.
      </p>
      <div className="jo-scroller jo-space" role="region" aria-label="Publication coverage by company" tabIndex="0">
        <table className="jo-table">
          <caption className="visually-hidden">Publication coverage of selected companies by measure</caption>
          <thead>
            <tr>
              <th scope="col">Company</th>
              {sources.map(([label]) => <th scope="col" key={label}>{label}</th>)}
              {poCompanies && <th scope="col">PO counts</th>}
              {fiscal && <th scope="col">Fiscal periods</th>}
            </tr>
          </thead>
          <tbody>
            {list.map((company) => {
              const poRow = (poCompanies?.data?.rows ?? []).find((row) => row?.company_code === company.code);
              const poStatus = poCompanies?.loading ? 'Loading…'
                : poCompanies?.error ? (isVersionError(poCompanies.error) ? 'Version changed' : 'Not published')
                  : poCompanies?.data && (poCompanies.data.version === null || poCompanies.data.version === undefined)
                    ? 'Version unavailable'
                    : poRow ? 'Published' : 'Missing';
              const fiscalStatus = fiscal?.loading ? 'Loading…'
                : fiscal?.error ? (isUnpublishedError(fiscal.error) ? 'Not published' : 'Unavailable')
                  : fiscal?.data?.version ? `Version ${fiscal.data.version}` : 'Unknown';
              return (
                <tr key={company.code}>
                  <th scope="row"><CompanyIdentity company={company} compactBadge /></th>
                  {sources.map(([label, state, noDates]) => {
                    const cov = measureCoverage(state, [company.code]);
                    const status = sourceState(state);
                    return (
                      <td key={label}>
                        <span className={`jo-tag ${cov.quiet?.includes(company.code) ? 'muted' : cov.missing.includes(company.code) || cov.status === 'unpublished' ? 'warn' : status.tone}`}>
                          {cov.quiet?.includes(company.code) ? cov.quietText
                            : cov.missing.includes(company.code) || cov.status === 'unpublished' ? 'Not published' : status.label}
                        </span>
                      </td>
                    );
                  })}
                  {poCompanies && <td><span className={`jo-tag ${poStatus === 'Published' ? 'good' : 'warn'}`}>{poStatus}</span></td>}
                  {fiscal && <td><span className="jo-tag">{fiscalStatus}</span></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="jo-space">
        {sources.map(([label, state, noDates]) => {
          const status = sourceState(state);
          const gaps = splitNotPublished(state?.data);
          return (
            <div className="jo-field jo-between" key={label}>
              <span><strong>{label}</strong> · {coverageTextFor(state?.data, noDates)}</span>
              <span className={`jo-tag ${status.tone}`}>
                {status.label}{gaps.missing.length ? ` · Missing ${gaps.missing.join(', ')}` : ''}
                {gaps.quiet.length ? ` · ${coverageGapText({ quiet: gaps.quiet, quietText: gaps.quietText })}` : ''}
              </span>
            </div>
          );
        })}
        <div className="jo-field jo-between">
          <span><strong>PO counts</strong> · {poCompanies?.data?.version ? `Version ${poCompanies.data.version}` : 'coverage date shown per row'}</span>
          <span className="jo-tag">{poCompanies?.error ? 'Not published' : poCompanies?.data?.rows?.length ? 'Published' : 'No rows returned'}</span>
        </div>
      </div>
    </JoDialog>
  );
}

export function CompanyDrawer({
  company, states, poCompanies, onClose, onSelectCompany, onOpenScope,
  numberPreferences = savedNumberFormat(), eur = false, eurMixed = false,
}) {
  if (!company) return null;
  const prefs = compareNumberPreferences(numberPreferences);
  const code = company.code;
  const currency = company.currency;
  const poRow = (poCompanies?.data?.rows ?? []).find((row) => row?.company_code === code);
  const invoices = states?.invoiced?.data;
  const counts = invoices ? invoiceCounts(invoices) : { byCompany: new Map(), basis: null, hasRows: false };
  const countEntry = counts.byCompany.get(code) ?? null;
  const nonPoRate = countEntry ? ratioPercent(countEntry.nonPo, countEntry.total) : null;
  const nonPoRateText = nonPoRate !== null ? formatRateDisplay(nonPoRate, prefs) : null;
  const poHeadersText = poRow ? (formatCountDisplay(String(poRow.po_headers ?? ''), prefs) ?? String(poRow.po_headers ?? '—')) : null;
  const poLinesText = poRow ? (formatCountDisplay(String(poRow.po_lines ?? ''), prefs) ?? String(poRow.po_lines ?? '—')) : null;
  const measures = [
    ['Invoiced', states.invoiced, false, true],
    ['Paid', states.paid, false, false],
    ['Committed', states.committed, false, false],
    ['Open commitment', states.open, true, false],
  ];
  return (
    <JoDialog
      title={company.name || 'Company details'}
      onClose={onClose}
      className="jo-drawer"
      footer={(
        <>
          <button type="button" className="jo-btn" onClick={onClose}>Close</button>
          {typeof onSelectCompany === 'function' ? (
            <button type="button" className="jo-btn primary" onClick={() => { onClose?.(); onSelectCompany(code); }}>
              View only {code}
            </button>
          ) : (
            <button type="button" className="jo-btn primary" onClick={() => { onClose?.(); onOpenScope?.(); }}>
              Add companies
            </button>
          )}
        </>
      )}
    >
      <div className="jo-between">
        <CompanyIdentity company={company} />
        <span className="jo-tag">{code} · {eur ? 'Group EUR' : currency || 'ISO unavailable'}</span>
      </div>
      <p className="jo-space jo-muted">
        {eur
          ? `Scope facts for ${code}. Amounts are in group currency EUR, converted and totalled by the server at the administrator’s rate type; the browser never converts or adds.`
          : `Scope facts for ${code}. Amounts remain in this company’s own currency; nothing is converted or combined.`}
      </p>
      {eur && eurMixed && (
        <p role="status" className="jo-state">EUR rate types changed; figures are being refreshed.</p>
      )}
      <h3 className="jo-space">PO and invoice coverage</h3>
      <div className="jo-field jo-between">
        <span>Purchase orders</span>
        <b>{poRow ? `${poHeadersText} POs · ${poLinesText} lines` : 'Not published'}</b>
      </div>
      <div className="jo-field jo-between">
        <span>PO counts service coverage</span>
        <b>{poRow?.date_from && poRow?.date_to ? `${datedText(poRow.date_from)} to ${datedText(poRow.date_to)}` : '—'}</b>
      </div>
      <div className="jo-field jo-between">
        <span>Invoice lines without PO</span>
        <b>{countEntry
          ? `${formatCountDisplay(countEntry.nonPo.toString(), prefs) ?? countEntry.nonPo.toString()} of ${formatCountDisplay(countEntry.total.toString(), prefs) ?? countEntry.total.toString()} lines${nonPoRateText !== null ? ` · ${nonPoRateText}` : ''} · basis ${basisLabel(countEntry.basis)}`
          : '—'}</b>
      </div>
      <div className="jo-field jo-between">
        <span>Overdue orders</span>
        <b>Not published</b>
      </div>
      <div className="jo-field jo-between">
        <span>Project margin change</span>
        <b>Project forecasts not published</b>
      </div>
      {measures.map(([label, state, noDates, origin]) => {
        const rows = eur
          ? { basis: 'EUR', rows: eurRowsForCompany(state?.data, code, null) }
          : rowsForCompany(state?.data, code, currency, null);
        const figures = eur
          ? eurFigureOfRows(rows.rows, true, { preferences: prefs, display: 'exact' })
          : figureOfRows(rows.rows, true, { preferences: prefs, display: 'exact' });
        const status = sourceState(state);
        const refused = eurRefusalReason(state?.error);
        return (
          <div className="jo-space" key={label}>
            <div className="jo-between">
              <h3>{label}</h3>
              <span className={`jo-tag ${status.tone}`}>{status.label}</span>
            </div>
            {rows.rows.length > 0 && !(eur && eurMixed) ? (
              <ul className="jo-figure-list">
                {figures.map((figure) => (
                  <li key={figure.key}>
                    <span>{figure.origin ? `${originLabel(figure.origin)} · ` : ''}{eur ? 'Group EUR' : basisLabel(rows.basis)}</span>
                    {eur ? (
                      <>
                        <EurAmount
                          state={figure.state === 'incomplete' || figure.state === 'none' ? 'incomplete' : 'ready'}
                          amount={figure.amount}
                          detail={figure.state === 'ready' ? null
                            : (figure.linesWithoutRate
                              ? `${figure.linesWithoutRate} ${figure.linesWithoutRate === 1 ? 'line has' : 'lines have'} no ${state?.data?.eur?.rate_type ?? 'EUR'} rate`
                              : null)}
                        />
                        <small className="jo-meta">exact {figure.exactAmount ?? '—'} EUR</small>
                      </>
                    ) : (
                      <>
                        <b>{figure.text}</b>
                        <small className="jo-meta">exact {figure.exactAmount} {figure.currency}</small>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="jo-muted">
                {state?.loading ? 'Loading…'
                  : refused ? refused
                    : state?.error && isUnpublishedError(state.error) ? 'Not published for this selection.'
                      : state?.error ? 'Could not be loaded; refresh on the dashboard.'
                        : state?.data && eur ? 'No EUR rows returned for this company.'
                          : state?.data ? 'No rows returned for this company on the published basis.' : 'Status unavailable.'}
              </p>
            )}
            <p className="jo-meta">{coverageTextFor(state?.data, noDates)}</p>
            {state?.data && origin && (
              <p className="jo-meta">Invoiced is shown per origin exactly as returned; origins are never summed in the browser.</p>
            )}
          </div>
        );
      })}
    </JoDialog>
  );
}
