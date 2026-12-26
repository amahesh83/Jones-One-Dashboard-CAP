import { useEffect, useState } from 'react';
import { json } from '../../api.js';
import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { failureMessageFor } from '../../service-state.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText } from '../../date-format.js';
import { usePinned } from '../../use-pinned.js';
import styles from './styles.js';
import {
  CURRENCY_NOTE, NO_EUR_NOTE, POSSIBLE_LABEL, POSSIBLE_NOTE,
  asOfText, categoryLabel, countLabel, documentsText, failureInfo, postingRange, recoverableAmount, recoverableCount, valueText,
} from './present.js';

// Recoverable money (owner decision 43): one page listing possible duplicate supplier invoices and possible unused
// supplier credits and advances, for Finance to check. Every figure is read from the published recoverable-money
// service; totals are server-side by company, category and document currency. The browser never sums or converts, no
// currency is combined, and no finding is presented as a confirmed duplicate, credit, advance or saving.
const SERVICE = 'odata/v4/recoverable-money/';
const NOTES = notesFor('recoverable-money');
const PAGE_SIZE = 200;
const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);

const COLUMNS = {
  Coverage: ['version', 'company_code', 'as_of', 'duplicate_window_days', 'source_items', 'items_after_as_of',
    'normal_items', 'special_gl_items', 'excluded_no_supplier', 'duplicate_docs_no_reference',
    'duplicate_docs_reversal_linked', 'duplicate_docs_non_positive', 'duplicate_docs_mixed', 'duplicate_groups',
    'duplicate_documents', 'credit_items', 'advance_items'],
  Totals: ['version', 'company_code', 'category', 'currency', 'amount_text', 'item_count'],
  Duplicates: ['version', 'company_code', 'group_no', 'supplier_id', 'invoice_reference', 'currency', 'document_amount',
    'duplicate_amount', 'document_count', 'first_posting_date', 'last_posting_date', 'documents', 'documents_truncated'],
  Credits: ['version', 'company_code', 'document_key', 'line_key', 'supplier_id', 'posting_date', 'currency', 'amount_text'],
  Advances: ['version', 'company_code', 'document_key', 'line_key', 'supplier_id', 'posting_date', 'currency',
    'amount_text', 'special_gl'],
};
const ORDER = {
  Coverage: 'company_code',
  Totals: 'company_code,category,currency',
  Duplicates: 'company_code,group_no',
  Credits: 'company_code,document_key,line_key',
  Advances: 'company_code,document_key,line_key',
};

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary, .topbar .scope-prompt')?.click();
}

function companyScopeText(companies) {
  if (companies === 'all') return 'All companies I can access';
  if (!companies) return 'No company selected';
  return String(companies).split(',').filter(Boolean).join(', ');
}

async function readEntity(entity, companies, version, signal) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const url = `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS[entity].join(',')}&$orderby=${encodeURIComponent(ORDER[entity])}&$top=${PAGE_SIZE}`;
  const body = await json(url, { signal });
  if (!Array.isArray(body?.value)) throw new Error(`The service returned an invalid ${entity} response.`);
  const rows = body.value;
  const rowVersion = version ?? rows[0]?.version ?? null;
  if (rows.some((row) => row.version !== rowVersion) || (rows.length && rowVersion === null)) {
    throw Object.assign(new Error(`The service returned ${entity} rows from different or unknown versions.`),
      { code: 'VersionChanged' });
  }
  return { rows, version: rowVersion };
}

async function readAll(companies, signal) {
  const coverage = await readEntity('Coverage', companies, null, signal);
  const version = coverage.version;
  if (version === null) {
    return { version: null, coverage: coverage.rows, totals: [], duplicates: [], credits: [], advances: [] };
  }
  const [totals, duplicates, credits, advances] = await Promise.all([
    readEntity('Totals', companies, version, signal),
    readEntity('Duplicates', companies, version, signal),
    readEntity('Credits', companies, version, signal),
    readEntity('Advances', companies, version, signal),
  ]);
  return {
    version,
    coverage: coverage.rows,
    totals: totals.rows,
    duplicates: duplicates.rows,
    credits: credits.rows,
    advances: advances.rows,
  };
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function TableWrap({ label, className = '', children }) {
  return (
    <div className={`recoverable-money-table-wrap${className ? ` ${className}` : ''}`} role="region"
      aria-label={label} tabIndex="0" onKeyDown={scrollTable}>
      {children}
    </div>
  );
}

function Amount({ value, row, asOf, label }) {
  return <ReportNumber result={recoverableAmount(value, {
    currency: row.currency, company: row.company_code, asOf, label,
  })} />;
}

function Count({ value, row, asOf, label }) {
  return <ReportNumber result={recoverableCount(value, { company: row.company_code, asOf, label })} />;
}

function TotalsTable({ rows, asOf }) {
  return (
    <TableWrap label="Possible recoverable amounts totals table">
      <table className="recoverable-money-table">
        <caption className="visually-hidden">Server-side possible recoverable amounts by company, category and document currency</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Category</th><th scope="col">Currency</th>
          <th scope="col">Rows counted</th><th scope="col">Possible amount</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.category}|${row.currency}`}>
          <th scope="row">{valueText(row.company_code)}</th>
          <td>{categoryLabel(row.category)}</td>
          <td>{valueText(row.currency)}</td>
          <td className="amount"><Count value={row.item_count} row={row} asOf={asOf} label={countLabel(row.category)} /></td>
          <td className="amount"><Amount value={row.amount_text} row={row} asOf={asOf} label="Possible amount" /></td>
        </tr>)}</tbody>
      </table>
    </TableWrap>
  );
}

function DuplicatesTable({ rows, asOf }) {
  return (
    <TableWrap label="Possible duplicate supplier invoices table">
      <table className="recoverable-money-table">
        <caption className="visually-hidden">Possible duplicate supplier invoice groups by company, supplier, invoice reference and document currency</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Supplier</th><th scope="col">Invoice reference</th>
          <th scope="col">Currency</th><th scope="col">Document amount</th><th scope="col">Possible duplicate amount</th>
          <th scope="col">Documents</th><th scope="col">Posting dates</th><th scope="col">Document numbers</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.group_no}`}>
          <th scope="row">{valueText(row.company_code)}</th>
          <td>{valueText(row.supplier_id)}</td>
          <td>{valueText(row.invoice_reference)}</td>
          <td>{valueText(row.currency)}</td>
          <td className="amount"><Amount value={row.document_amount} row={row} asOf={asOf} label="Document amount" /></td>
          <td className="amount"><Amount value={row.duplicate_amount} row={row} asOf={asOf} label="Possible duplicate amount" /></td>
          <td className="amount"><Count value={row.document_count} row={row} asOf={asOf} label="Documents" /></td>
          <td>{postingRange(row.first_posting_date, row.last_posting_date)}</td>
          <td className="wrap">{documentsText(row)}</td>
        </tr>)}</tbody>
      </table>
    </TableWrap>
  );
}

function ItemTable({ rows, asOf, label, tableLabel, caption }) {
  return (
    <TableWrap label={tableLabel}>
      <table className="recoverable-money-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Supplier</th><th scope="col">Document</th>
          <th scope="col">Line</th><th scope="col">Posting date</th><th scope="col">Currency</th>
          <th scope="col">Amount</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.document_key}|${row.line_key}`}>
          <th scope="row">{valueText(row.company_code)}</th>
          <td>{valueText(row.supplier_id)}</td>
          <td>{valueText(row.document_key)}</td>
          <td>{valueText(row.line_key)}</td>
          <td>{asOfText(row.posting_date)}</td>
          <td>{valueText(row.currency)}</td>
          <td className="amount"><Amount value={row.amount_text} row={row} asOf={asOf} label={label} /></td>
        </tr>)}</tbody>
      </table>
    </TableWrap>
  );
}

function CoverageTable({ rows }) {
  return (
    <TableWrap label="Recoverable money coverage and exclusions table">
      <table className="recoverable-money-table">
        <caption className="visually-hidden">Source item counts, exclusions and listed candidates by company</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">As of</th><th scope="col">Window (days)</th>
          <th scope="col">Source items</th><th scope="col">After as of</th><th scope="col">Normal items</th>
          <th scope="col">Special G/L</th><th scope="col">No supplier</th><th scope="col">No reference</th>
          <th scope="col">Reversal linked</th><th scope="col">Non-positive</th><th scope="col">Mixed</th>
          <th scope="col">Duplicate groups</th><th scope="col">Duplicate documents</th>
          <th scope="col">Credits</th><th scope="col">Advances</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.company_code}>
          <th scope="row">{valueText(row.company_code)}</th>
          <td>{asOfText(row.as_of)}</td>
          <td className="amount"><Count value={row.duplicate_window_days} row={row} asOf={row.as_of} label="Window days" /></td>
          <td className="amount"><Count value={row.source_items} row={row} asOf={row.as_of} label="Source items" /></td>
          <td className="amount"><Count value={row.items_after_as_of} row={row} asOf={row.as_of} label="After as of" /></td>
          <td className="amount"><Count value={row.normal_items} row={row} asOf={row.as_of} label="Normal items" /></td>
          <td className="amount"><Count value={row.special_gl_items} row={row} asOf={row.as_of} label="Special G/L items" /></td>
          <td className="amount"><Count value={row.excluded_no_supplier} row={row} asOf={row.as_of} label="Excluded no supplier" /></td>
          <td className="amount"><Count value={row.duplicate_docs_no_reference} row={row} asOf={row.as_of} label="Excluded no reference" /></td>
          <td className="amount"><Count value={row.duplicate_docs_reversal_linked} row={row} asOf={row.as_of} label="Excluded reversal linked" /></td>
          <td className="amount"><Count value={row.duplicate_docs_non_positive} row={row} asOf={row.as_of} label="Excluded non-positive" /></td>
          <td className="amount"><Count value={row.duplicate_docs_mixed} row={row} asOf={row.as_of} label="Excluded mixed" /></td>
          <td className="amount"><Count value={row.duplicate_groups} row={row} asOf={row.as_of} label="Duplicate groups" /></td>
          <td className="amount"><Count value={row.duplicate_documents} row={row} asOf={row.as_of} label="Duplicate documents" /></td>
          <td className="amount"><Count value={row.credit_items} row={row} asOf={row.as_of} label="Credit items" /></td>
          <td className="amount"><Count value={row.advance_items} row={row} asOf={row.as_of} label="Advance items" /></td>
        </tr>)}</tbody>
      </table>
    </TableWrap>
  );
}

function Empty({ title, reason }) {
  return <ReportStatePanel state="empty" title={title} reason={reason} />;
}

function Page({ view, routeTab = null, onRouteState }) {
  const origin = useDataOrigin('recoverable-money');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [pinned, togglePinned] = usePinned('recoverable-money');

  useEffect(() => {
    const next = routeTabOf(routeTab);
    setTab(next ?? 'overview');
  }, [routeTab]);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    readAll(view.companies, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) { setError(failure); setData(null); }
    });
    return () => controller.abort();
  }, [view.companies, reload]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

  const info = failureInfo(error, error ? failureMessageFor(error, 'Recoverable money') : null);
  const status = info ? (
    <ReportStatePanel
      {...info}
      onRetry={info.state === 'error' ? () => setReload((value) => value + 1) : undefined}
      retryLabel="Retry report"
    >
      {info.state === 'stale' && (
        <button type="button" className="btn ghost sm" onClick={() => setReload((value) => value + 1)}>Refresh report</button>
      )}
    </ReportStatePanel>
  ) : !data ? <ReportStatePanel state="loading" skeleton="panel" /> : null;

  const companies = companyScopeText(view.companies);
  const rows = data?.coverage ?? [];
  const asOfValues = [...new Set(rows.map((row) => row.as_of).filter(Boolean))];
  const asOfDescription = asOfValues.length === 1 ? asOfValues[0] : 'as-of date per coverage row';
  const asOf = asOfValues.length === 1 ? asOfValues[0] : undefined;
  const hasVersion = Boolean(data && data.version !== null);
  const hasCandidates = hasVersion
    && (data.totals.length > 0 || data.duplicates.length > 0 || data.credits.length > 0 || data.advances.length > 0);

  const scopeBar = (
    <section className="recoverable-money-intro scopeband panel" aria-label="Applied scope">
      <p className="recoverable-money-possible"><strong>{POSSIBLE_LABEL}</strong></p>
      <p>{POSSIBLE_NOTE} {CURRENCY_NOTE} {NO_EUR_NOTE}</p>
      <p className="recoverable-money-synthetic">{originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP')}</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>As of: {asOfText(asOfDescription === 'as-of date per coverage row' ? null : asOfDescription)} · duplicate window: inclusive {data?.coverage?.[0]?.duplicate_window_days ?? 'unknown'} days between the first and a later document posting date in a candidate group.</p>
      <p>This is an as-of snapshot; the dashboard date range does not filter it. Possible items only: Finance must check every row before trusting it.</p>
      {data && <p className="recoverable-money-version">{data.version === null
        ? 'No row version was returned for this empty company scope; publication state is unknown.'
        : `Data version ${data.version}`}</p>}
    </section>
  );

  const figure = (
    <div className="recoverable-money-figure">
      <p className="eyebrow">{POSSIBLE_LABEL}</p>
      <p className="recoverable-money-figure-value">{hasVersion
        ? `${data.duplicates.length} possible duplicate group${data.duplicates.length === 1 ? '' : 's'} · ${data.credits.length} possible credit item${data.credits.length === 1 ? '' : 's'} · ${data.advances.length} possible advance item${data.advances.length === 1 ? '' : 's'} loaded`
        : 'No publication loaded for this selection'}</p>
      <p className="muted">As of: {asOfText(asOfDescription === 'as-of date per coverage row' ? null : asOfDescription)}</p>
      <p className="muted">Server totals by company, category and document currency; currencies are never added together. Lists show at most the first {PAGE_SIZE} rows returned for each entity. Possible items only — never confirmed duplicates, credits, advances or savings.</p>
    </div>
  );

  const overview = (
    <>
      {status}
      {hasVersion && (
        <>
          <section className="recoverable-money-section" aria-labelledby="recoverable-money-totals-heading">
            <h2 id="recoverable-money-totals-heading">Possible amounts by company, category and currency</h2>
            <p className="recoverable-money-hint">Server-side totals of the listed possible items only. Different currencies and companies are separate and never added together. Rows counted are duplicate candidate groups for possible duplicates and individual items for credits and advances. {POSSIBLE_LABEL}.</p>
            {data.totals.length
              ? <TotalsTable rows={data.totals} asOf={asOf} />
              : <Empty title="No possible amounts listed" reason="No possible duplicate invoice, credit or advance total was returned for this selection. Empty rows do not establish zero." />}
          </section>
          <section className="recoverable-money-section" aria-labelledby="recoverable-money-duplicates-heading">
            <h2 id="recoverable-money-duplicates-heading">Possible duplicate supplier invoices</h2>
            <p className="recoverable-money-hint">Same company, supplier, trimmed invoice reference, currency and exact document amount, with posting dates inside the window. Reversal-linked, reference-less, mixed, net-zero and non-positive documents are excluded. {POSSIBLE_LABEL}.</p>
            {data.duplicates.length
              ? <DuplicatesTable rows={data.duplicates} asOf={asOf} />
              : <Empty title="No possible duplicate invoices listed" reason="No candidate group was returned for this selection. Empty rows do not establish zero or that no duplicate exists." />}
          </section>
          <section className="recoverable-money-section" aria-labelledby="recoverable-money-credits-heading">
            <h2 id="recoverable-money-credits-heading">Possible unused supplier credits</h2>
            <p className="recoverable-money-hint">Open normal supplier debit items (not cleared by the as-of date). They may be credit memos, overpayments, returns or adjustments; this list does not identify one. {POSSIBLE_LABEL}.</p>
            {data.credits.length
              ? <ItemTable rows={data.credits} asOf={asOf} label="Possible credit amount" tableLabel="Possible unused supplier credits table" caption="Open supplier debit items by company, supplier, document, line, posting date and document currency" />
              : <Empty title="No possible supplier credits listed" reason="No open supplier debit item was returned for this selection. Empty rows do not establish zero." />}
          </section>
          <section className="recoverable-money-section" aria-labelledby="recoverable-money-advances-heading">
            <h2 id="recoverable-money-advances-heading">Possible unused supplier advances</h2>
            <p className="recoverable-money-hint">Open special G/L down-payment items (UMSKZ A on the debit side). Down-payment requests (F) and other special G/L items are excluded. {POSSIBLE_LABEL}.</p>
            {data.advances.length
              ? <ItemTable rows={data.advances} asOf={asOf} label="Possible advance amount" tableLabel="Possible unused supplier advances table" caption="Open supplier down-payment items by company, supplier, document, line, posting date and document currency" />
              : <Empty title="No possible supplier advances listed" reason="No open supplier down-payment item was returned for this selection. Empty rows do not establish zero." />}
          </section>
        </>
      )}
      {data && !hasVersion && (
        <Empty title="No matching data" reason="No published coverage row was returned for this company scope. Empty rows do not establish zero and publication state is unknown." />
      )}
    </>
  );

  const rowsPanel = (
    <>
      {status}
      {hasVersion && (
        <>
          <section className="recoverable-money-section" aria-label="Coverage and exclusions">
            <h2>Coverage and exclusions</h2>
            <p className="recoverable-money-hint">Counts of source items read, items left out and candidates listed by company. These counts explain what was excluded; they do not establish a zero amount. {POSSIBLE_LABEL}.</p>
            {rows.length
              ? <CoverageTable rows={rows} />
              : <Empty title="No coverage rows" reason="No coverage row was returned for this selection." />}
          </section>
          <section className="recoverable-money-section" aria-label="All possible lists">
            <h2>All possible lists</h2>
            <p className="recoverable-money-hint">The same loaded rows as Overview, shown here for checking. No browser total is calculated.</p>
            {hasCandidates
              ? <>
                {data.totals.length > 0 && <TotalsTable rows={data.totals} asOf={asOf} />}
                {data.duplicates.length > 0 && <DuplicatesTable rows={data.duplicates} asOf={asOf} />}
                {data.credits.length > 0 && <ItemTable rows={data.credits} asOf={asOf} label="Possible credit amount" tableLabel="Possible unused supplier credits table" caption="Open supplier debit items by company, supplier, document, line, posting date and document currency" />}
                {data.advances.length > 0 && <ItemTable rows={data.advances} asOf={asOf} label="Possible advance amount" tableLabel="Possible unused supplier advances table" caption="Open supplier down-payment items by company, supplier, document, line, posting date and document currency" />}
              </>
              : <Empty title="No possible items listed" reason="Empty rows do not establish zero." />}
          </section>
        </>
      )}
    </>
  );

  const exportsPanel = (
    <>
      {status}
      <ReportStatePanel state="unsupported" title="Export not available"
        reason="Recoverable money has no export function. No CSV or Excel file is produced and no wider or unfiltered extract is offered. Finance should check items in SAP." />
    </>
  );

  return (
    <div className="recoverable-money">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Recoverable money report"
        reportTitle="Recoverable money"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Finance & Payables"
        backHref="#/area/payables"
        eyebrow="Payables / report"
        definition={NOTES.definition}
        calculation={calculationLines(NOTES)}
        definitionDetails={[
          { label: 'Label', text: POSSIBLE_LABEL },
          { label: 'As of', text: asOfDescription },
          { label: 'Currency basis', text: `${CURRENCY_NOTE} ${NO_EUR_NOTE}` },
          { label: 'Data status', text: originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP') },
        ]}
        availableFilters={['company_code']}
        dateSemantics="as-of"
        asOf={asOfDescription}
        companyLabel={companies}
        onOpenCompanyPicker={openScopePicker}
        currencyModes={['DOCUMENT']}
        basisNote="Document currency only. Company-local currency and Group EUR are not built for this report."
        question="Where might money be tied up in duplicate invoices, unused credits or advances?"
        explanation="Possible duplicate supplier invoices and unused supplier credits and advances, listed for Finance to check. Document currency only; indicative, not certified to SAP, and never presented as confirmed duplicates, credits, advances or savings."
        scopeBar={scopeBar}
        figure={figure}
        resultCount={hasVersion ? `${data.duplicates.length} duplicate candidates · ${data.credits.length} credits · ${data.advances.length} advances loaded` : null}
        exportAction={<span className="tag">On-screen only</span>}
        tab={tab}
        onTabChange={changeTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        explore={[
          { key: 'payables-ageing', label: 'Payables Ageing', href: '#/report/payables-ageing' },
          { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
        ]}
        footNote={data && data.version !== null
          ? <>{POSSIBLE_LABEL} · Source: published recoverable money · Data version {data.version} · Read only · not reconciled to SAP</>
          : <>{POSSIBLE_LABEL} · Source: published recoverable money · Read only · not reconciled to SAP</>}
      />
    </div>
  );
}

export default { id: 'recoverable-money', title: 'Recoverable money', order: 72, area: 'payables', kind: 'report', Page };
