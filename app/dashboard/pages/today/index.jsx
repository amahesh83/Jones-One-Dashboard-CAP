import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { dated, text } from '../../api.js';
import styles from './styles.js';

const INVOICED = 'odata/v4/invoiced/';
const OPEN = 'odata/v4/open-commitment/';
const COUNTS = 'odata/v4/po-counts/';
const PAGE_SIZE = 50;
const EMPTY = { loading: true, loadingMore: false, data: null, error: null };

function includedDates(view, summary) {
  if (!view.from || !view.to || !summary.covered_from || !summary.covered_to) return 'unavailable';
  const from = view.from > summary.covered_from ? view.from : summary.covered_from;
  const to = view.to < summary.covered_to ? view.to : summary.covered_to;
  return from <= to ? `${from} to ${to}` : 'no overlapping dates';
}

async function read(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

async function readList(kind, companies, skip, version, signal) {
  const isOpen = kind === 'open';
  const entity = isOpen ? 'Groups' : 'Companies';
  const fields = isOpen
    ? 'version,company_code,category,basis,currency,open_commitment,line_count'
    : 'version,company_code,date_from,date_to,po_headers,po_lines';
  const order = isOpen ? 'company_code,basis,currency,category' : 'company_code';
  const expected = version === null ? '' : `&expected_version=${version}`;
  const url = `${isOpen ? OPEN : COUNTS}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${fields}&$orderby=${order}&$top=${PAGE_SIZE}&$skip=${skip}`;
  const { value = [] } = await read(url, signal);
  const nextVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== nextVersion)) {
    throw Object.assign(new Error('The service returned rows from different versions.'), { code: 'VersionChanged' });
  }
  return { rows: value, version: nextVersion, more: value.length === PAGE_SIZE && nextVersion !== null,
    unpinnedMore: value.length === PAGE_SIZE && nextVersion === null };
}

async function readInvoiced(view, signal) {
  const summary = await read(`${INVOICED}summary(companies=${text(view.companies)}${dated(view)})`, signal);
  let spend;
  try {
    spend = await read(`${INVOICED}supplierSpend(companies=${text(view.companies)}${dated(view)},expected_version=${summary.version})`, signal);
  } catch (error) {
    if (error.code === 'VersionChanged' || error.status === 409) {
      throw Object.assign(error, { code: 'VersionChanged' });
    }
    return { summary, spend: null, spendError: error };
  }
  if (spend.version !== summary.version) {
    throw Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' });
  }
  return { summary, spend };
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * Math.round(event.currentTarget.clientWidth * 0.8);
}

function Table({ label, columns, rows, row }) {
  if (!rows.length) return <p role="status" className="today-status">No rows were returned. An empty response does not establish a zero total.</p>;
  return <>
    <p className="today-table-hint">Focus the table and use arrow keys to scroll on narrow screens.</p>
    <div className="today-table-wrap" role="region" aria-label={label} tabIndex="0" onKeyDown={scrollTable}>
      <table className="today-table"><caption className="visually-hidden">{label}, returned by the published service</caption>
        <thead><tr>{columns.map((column) => <th scope="col" key={column[0]}>{column[1]}</th>)}</tr></thead>
        <tbody>{rows.map((item, index) => <tr key={row(item, index)}>
          {columns.map(([key]) => <td key={key} className={key === 'total' || key === 'open_commitment' || key === 'lines' || key === 'line_count' || key === 'po_headers' || key === 'po_lines' ? 'amount' : ''}>{item[key]}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function Section({ name, state, refresh, children }) {
  return <section className="today-card" aria-label={name}>
    <h2>{name}</h2>
    {state.loading && <p role="status" className="today-status">Loading {name.toLowerCase()}…</p>}
    {state.error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : state.error && <p role="alert" className="today-error">
      {state.error.code === 'VersionChanged' ? `The ${name} data version changed. This section’s previous values are withheld. ` : `${name} could not be loaded: ${state.error.message}. `}
      <button type="button" onClick={refresh}>Refresh report</button>
    </p>}
    {!state.loading && !state.error && children}
  </section>;
}

function Page({ view }) {
  const [sections, setSections] = useState({ invoiced: { ...EMPTY }, open: { ...EMPTY }, counts: { ...EMPTY } });
  const [reload, setReload] = useState(0);
  const controllers = useRef(new Set());
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dateLabel = view.from && view.to ? `${view.from} to ${view.to}` : 'No posting-date range selected';
  const update = (key, patch) => setSections((current) => ({ ...current,
    [key]: typeof patch === 'function' ? patch(current[key]) : { ...current[key], ...patch } }));

  useEffect(() => {
    let active = true;
    controllers.current.forEach((controller) => controller.abort());
    controllers.current.clear();
    setSections({ invoiced: { ...EMPTY }, open: { ...EMPTY }, counts: { ...EMPTY } });
    const controller = () => { const item = new AbortController(); controllers.current.add(item); return item; };
    const load = async (key, task) => {
      const item = controller();
      try {
        const data = await task(item.signal);
        if (active) update(key, { loading: false, data, error: null });
      } catch (error) {
        if (active && !item.signal.aborted) update(key, { loading: false, data: null, error });
      } finally { controllers.current.delete(item); }
    };
    load('invoiced', (signal) => readInvoiced(view, signal));
    load('open', (signal) => readList('open', view.companies, 0, null, signal));
    load('counts', (signal) => readList('counts', view.companies, 0, null, signal));
    return () => { active = false; controllers.current.forEach((item) => item.abort()); controllers.current.clear(); };
  }, [view, reload]);

  async function loadMore(key, kind) {
    const state = sections[key];
    if (!state.data?.more || state.loadingMore || state.data.version === null) return;
    const item = new AbortController();
    controllers.current.add(item);
    update(key, { loadingMore: true, error: null });
    try {
      const next = await readList(kind, view.companies, state.data.rows.length, state.data.version, item.signal);
      if (!item.signal.aborted) update(key, (current) => current.data.version === next.version
        ? { data: { ...current.data, rows: [...current.data.rows, ...next.rows], more: next.more, unpinnedMore: next.unpinnedMore }, loadingMore: false }
        : { data: null, error: Object.assign(new Error('The service version changed.'), { code: 'VersionChanged' }), loadingMore: false });
    } catch (error) {
      if (!item.signal.aborted) update(key, { data: error.code === 'VersionChanged' ? null : state.data, error, loadingMore: false });
    } finally { controllers.current.delete(item); }
  }

  const refresh = () => setReload((value) => value + 1);
  const invoiced = sections.invoiced.data;
  const open = sections.open.data;
  const counts = sections.counts.data;
  return <>
    <style>{styles}</style>
    <section className="today-overview" aria-label="Today overview">
      <div className="today-intro">
        <p className="eyebrow">TODAY · OVERVIEW</p>
        <p><strong>Synthetic data · not reconciled or certified to SAP.</strong> Applied companies: {appliedCompanies}.</p>
        <p>Invoiced follows the selected posting dates ({dateLabel}). Open Commitment and PO counts are date-free; their service coverage is shown below. Each measure has its own version. There is no shared cross-service snapshot.</p>
      </div>
      <div className="today-grid">
        <Section name="Invoiced" state={sections.invoiced} refresh={refresh}>
          {invoiced && <>
            <p className="today-meta">Invoiced version {invoiced.summary.version} · supplier-class request pinned to this version · selected posting dates: {dateLabel} · published coverage: {invoiced.summary.covered_from && invoiced.summary.covered_to ? `${invoiced.summary.covered_from} to ${invoiced.summary.covered_to}` : 'unavailable'}</p>
            {invoiced.summary.not_published?.length > 0 && <p role="note" className="today-hint">Invoiced not loaded yet for: {invoiced.summary.not_published.join(', ')}.</p>}
            {invoiced.spendError?.code === 'TooManyRows' && <p role="note" className="today-hint">The supplier-class breakdown exceeds the service row limit. Narrow the supported Invoiced posting-date range and retry.</p>}
            {invoiced.spendError && invoiced.spendError.code !== 'TooManyRows' && <p role="alert" className="today-error">Supplier-class breakdown could not be loaded: {invoiced.spendError.message}. The Invoiced summary remains available.</p>}
            {invoiced.spend?.not_published?.length > 0 && <p role="note" className="today-hint">Supplier classes not loaded yet for: {invoiced.spend.not_published.join(', ')}.</p>}
            {invoiced.summary.readiness === 'partial' && <p role="status" className="today-hint">Partial coverage · included overlap: {includedDates(view, invoiced.summary)}.</p>}
            {invoiced.summary.readiness === 'wrong-period' && <p role="status" className="today-hint">No data for the selected dates; see the returned service coverage above.</p>}
            {invoiced.summary.readiness === 'no-data' && <p role="status" className="today-hint">No invoices were returned for this selection.</p>}
            <Table label="Invoiced exact totals" columns={[
              ['company_code', 'Company'], ['basis', 'Basis'], ['currency', 'Currency'], ['origin', 'Source'], ['total', 'Exact amount'], ['lines', 'Lines'],
            ]} rows={invoiced.summary.totals} row={(item) => `${item.company_code}|${item.basis}|${item.currency}|${item.origin}`} />
            <h3 className="today-subheading">Supplier classes · exact service values</h3>
            {invoiced.spend && <Table label="Supplier class exact amounts" columns={[
              ['company_code', 'Company'], ['basis', 'Basis'], ['currency', 'Currency'], ['bucket', 'Supplier class'], ['amount', 'Exact amount'],
            ]} rows={invoiced.spend.groups.flatMap((item) => item.buckets.map((bucket) => ({ ...item, bucket: bucket.bucket, amount: bucket.amount })))}
            row={(item) => `${item.company_code}|${item.basis}|${item.currency}|${item.bucket}`} />}
          </>}
        </Section>
        <Section name="Open Commitment" state={sections.open} refresh={refresh}>
          {open && <>
            <p className="today-meta">Open Commitment version {open.version ?? 'unknown'} · dashboard dates are not applied.</p>
            {open.version === null && <p role="note" className="today-hint">No row version was returned; publication state is unknown.</p>}
            <Table label="Open Commitment groups" columns={[
              ['company_code', 'Company'], ['category', 'Category'], ['basis', 'Basis'], ['currency', 'Currency'], ['open_commitment', 'Exact commitment'], ['line_count', 'Lines'],
            ]} rows={open.rows} row={(item) => `${item.company_code}|${item.category}|${item.basis}|${item.currency}`} />
            {open.unpinnedMore && <p role="note" className="today-hint">More rows were not requested because no version was returned to pin the next page.</p>}
            {open.more && <button className="today-more" type="button" disabled={sections.open.loadingMore} onClick={() => loadMore('open', 'open')}>{sections.open.loadingMore ? 'Loading…' : 'More groups'}</button>}
          </>}
        </Section>
        <Section name="PO count coverage" state={sections.counts} refresh={refresh}>
          {counts && <>
            <p className="today-meta">PO counts version {counts.version ?? 'unknown'} · dashboard dates are not applied.</p>
            {counts.version === null && <p role="note" className="today-hint">No row version was returned; publication state is unknown.</p>}
            <Table label="PO count coverage by company" columns={[
              ['company_code', 'Company'], ['date_from', 'Coverage from'], ['date_to', 'Coverage to'], ['po_headers', 'PO headers'], ['po_lines', 'Eligible lines'],
            ]} rows={counts.rows} row={(item) => item.company_code} />
            {counts.unpinnedMore && <p role="note" className="today-hint">More rows were not requested because no version was returned to pin the next page.</p>}
            {counts.more && <button className="today-more" type="button" disabled={sections.counts.loadingMore} onClick={() => loadMore('counts', 'counts')}>{sections.counts.loadingMore ? 'Loading…' : 'More companies'}</button>}
          </>}
        </Section>
      </div>
      <section className="today-unavailable" aria-label="Other dashboard areas">
        <h2>Other dashboard areas</h2>
        <div className="today-unavailable-grid">{['Ordered summary', 'Paid summary', 'Needs your attention', 'Where work is waiting'].map((item) =>
          <article key={item}><h3>{item}</h3><p>Not available from the current published services.</p></article>)}</div>
      </section>
    </section>
  </>;
}

export default { id: 'today', title: 'Today', order: 5, area: null, kind: 'reference', Page };
