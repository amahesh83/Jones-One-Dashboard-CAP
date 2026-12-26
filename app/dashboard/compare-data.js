// Shared service reads for the Overview and Compare companies screens.
//
// Preserves every existing Home read and its version rules: Invoiced summary
// and its supplierSpend breakdown pinned to the summary version, Paid,
// Committed and date-free Open Commitment summaries, and paged fiscal periods
// pinned to the first page version. Adds only existing published reads the
// target needs: companies/myCompanies() for role-safe identities and ISO
// currency, po-counts/Companies and po-counts/Vendors (bounded to 200 rows).
// Each source keeps its own loading, error and publication state; a slow old
// scope response is aborted and discarded.
import { useEffect, useRef, useState } from 'react';
import { dated, text } from './api.js';
import { readMyCompanies } from './my-companies.js';
import { isUnpublishedError, isVersionError, supplierRankUrl, eurRateTypes } from './compare-model.js';
import { sanitizeServiceError } from './service-state.js';

const INVOICED = 'odata/v4/invoiced/';
const PAID = 'odata/v4/paid/';
const COMMITTED = 'odata/v4/committed/';
const OPEN_COMMITMENT = 'odata/v4/open-commitment/';
const FISCAL = 'odata/v4/fiscal-periods/';
const PO_COUNTS = 'odata/v4/po-counts/';
const FISCAL_COLUMNS = ['version', 'company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin', 'total', 'lines'];
const FISCAL_ORDER = ['company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin'];
const FISCAL_PAGE = 200;
const ENTITY_PAGE = 200;

export async function read(url, signal) {
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    // The request guard's typed errors (expired session, web page) stay as they are.
    if (error?.name === 'AbortError' || error?.name === 'ApiError') throw error;
    throw Object.assign(new Error('the service could not be reached'), { kind: 'network' });
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw sanitizeServiceError(Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code, noActivity: body.error?.['@jod.no_activity'],
    }), `Request failed (${response.status})`);
  }
  try {
    return await response.json();
  } catch (error) {
    if (error?.name === 'ApiError') throw error;
    throw Object.assign(new Error('the service returned an unexpected response instead of JSON'), {
      status: response.status, kind: 'malformed',
    });
  }
}

function fiscalUrl(companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${FISCAL}Periods?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${FISCAL_COLUMNS.join(',')}&$orderby=${FISCAL_ORDER.join(',')}&$top=${FISCAL_PAGE}&$skip=${skip}`;
}

async function readFiscalPage(companies, skip, version, signal) {
  const { value = [] } = await read(fiscalUrl(companies, skip, version), signal);
  const rows = Array.isArray(value) ? value : [];
  const rowVersion = version ?? rows[0]?.version ?? null;
  if (rows.some((row) => row.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned fiscal periods from different versions.'), { code: 'VersionChanged' });
  }
  return { rows, version: rowVersion, more: rows.length === FISCAL_PAGE };
}

async function readEntity(url, signal) {
  const { value = [] } = await read(url, signal);
  const rows = Array.isArray(value) ? value : [];
  const rowVersion = rows[0]?.version ?? null;
  if (rows.some((row) => (row.version ?? null) !== rowVersion) || (rows.length && rowVersion === null)) {
    throw Object.assign(new Error('The service returned rows from different or unknown versions.'), { code: 'VersionChanged' });
  }
  return { rows, version: rowVersion };
}

async function readCompanies(fresh) {
  const data = await readMyCompanies({ fresh, current: true });
  return Array.isArray(data?.value) ? data.value : [];
}

const EMPTY_SUMMARY = { loading: true, data: null, error: null, scope: null };

// The summary URLs of Compare. Group EUR asks the server for its own EUR figures: the browser never converts.
export function overviewSummaryUrls(view, { eur = false } = {}) {
  const eurArg = eur ? ",currency_view='EUR'" : '';
  const scope = `companies=${text(view.companies)}${dated(view)}`;
  return {
    invoiced: `${INVOICED}summary(${scope}${eurArg})`,
    paid: `${PAID}summary(${scope}${eurArg})`,
    committed: `${COMMITTED}summary(${scope}${eurArg})`,
    open: `${OPEN_COMMITMENT}summary(companies=${text(view.companies)}${eurArg})`,
  };
}

export function supplierSpendUrl({ companies, from, to }, version, { eur = false, rateType = null } = {}) {
  const eurArgs = eur
    ? `,currency_view='EUR'${rateType ? `,expected_rate_type=${text(rateType)}` : ''}` : '';
  return `${INVOICED}supplierSpend(companies=${text(companies)}${dated({ from, to })},`
    + `expected_version=${version}${eurArgs})`;
}

// A state tagged with an older scope is never rendered as current data: it is
// treated as still loading for the new scope, so an old response can never sit
// under new labels even for a frame.
function forScope(state, scope, loadingFields = {}) {
  if (!state || state.scope === scope) return state;
  return { ...EMPTY_SUMMARY, ...loadingFields, scope };
}

export function useOverviewData(view, { eur = false } = {}) {
  const [reload, setReload] = useState(0);
  const [companies, setCompanies] = useState({ loading: true, rows: [], error: null });
  const [invoiced, setInvoiced] = useState({ loading: true, data: null, spend: null, spendError: null, error: null, scope: null });
  const [paid, setPaid] = useState({ ...EMPTY_SUMMARY });
  const [committed, setCommitted] = useState({ ...EMPTY_SUMMARY });
  const [open, setOpen] = useState({ ...EMPTY_SUMMARY });
  const [fiscal, setFiscal] = useState({ loading: true, loadingMore: false, data: null, error: null, scope: null });
  const [poCompanies, setPoCompanies] = useState({ loading: true, data: null, error: null, scope: null });
  const [poVendors, setPoVendors] = useState({ loading: true, data: null, error: null, scope: null });
  const [supplierRange, setSupplierRange] = useState(null);
  const [eurRefreshed, setEurRefreshed] = useState(false);
  const eurTriedRef = useRef(null);
  const fiscalController = useRef(null);

  const companiesList = view?.companies ?? '';
  const hasScope = Boolean(companiesList);
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  const scopeKey = `${companiesList}|${from}|${to}|${eur ? 'EUR' : 'company'}`;
  const activeSupplierRange = supplierRange?.scope === scopeKey ? supplierRange : null;
  const supplierFrom = activeSupplierRange ? activeSupplierRange.from : from;
  const supplierTo = activeSupplierRange ? activeSupplierRange.to : to;
  const invoicedScope = `${scopeKey}|${supplierFrom}|${supplierTo}`;
  const scopeView = { companies: companiesList, from, to };

  // Companies are scope-free (the caller's own authorised list only) and are
  // loaded once per mount or explicit refresh, not on every scope change.
  useEffect(() => {
    const controller = new globalThis.AbortController();
    let active = true;
    // Keep the already-loaded authorised company list visible during a refresh
    // so panels are not unmounted; replace it when the fresh read settles.
    setCompanies((current) => ({ loading: true, rows: current.rows, error: null }));
    readCompanies(reload > 0)
      .then((rows) => { if (active && !controller.signal.aborted) setCompanies({ loading: false, rows, error: null }); })
      .catch((error) => { if (active && !controller.signal.aborted) setCompanies({ loading: false, rows: [], error }); });
    return () => { active = false; controller.abort(); };
  }, [reload]);

  useEffect(() => {
    if (supplierRange && supplierRange.scope !== scopeKey) setSupplierRange(null);
  }, [scopeKey, supplierRange]);

  // EUR answers at two rate types are never shown together: read every measure again, once per scope.
  const eurTypes = eur ? eurRateTypes({
    invoiced: invoiced.scope === invoicedScope ? invoiced : null,
    paid: paid.scope === scopeKey ? paid : null,
    committed: committed.scope === scopeKey ? committed : null,
    open: open.scope === scopeKey ? open : null,
  }) : [];
  const spendRateChanged = eur && invoiced.scope === invoicedScope
    && invoiced.spendError?.code === 'RateTypeChanged';
  const eurMixed = eur && (eurTypes.length > 1 || spendRateChanged);
  useEffect(() => {
    setEurRefreshed(false);
    eurTriedRef.current = null;
  }, [eur, scopeKey]);
  useEffect(() => {
    if (!eur || !eurMixed || eurTriedRef.current === scopeKey) return;
    eurTriedRef.current = scopeKey;
    setEurRefreshed(true);
    setReload((value) => value + 1);
  }, [eur, eurMixed, scopeKey]);

  // Invoiced summary and its supplier-class breakdown pinned to that summary
  // version. A version conflict withholds both; TooManyRows keeps the summary.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    let active = true;
    setInvoiced({ loading: true, data: null, spend: null, spendError: null, error: null, scope: invoicedScope });
    (async () => {
      try {
        const summary = await read(overviewSummaryUrls(scopeView, { eur }).invoiced, controller.signal);
        let spend = null;
        let spendError = null;
        const supplierView = { from: supplierFrom, to: supplierTo };
        try {
          const spendUrl = supplierSpendUrl({ companies: companiesList, ...supplierView }, summary.version,
            { eur, rateType: eur ? summary.eur?.rate_type ?? null : null });
          spend = await read(spendUrl, controller.signal);
        } catch (error) {
          if (isVersionError(error)) throw Object.assign(error, { code: 'VersionChanged' });
          spendError = error;
        }
        if (!spendError && spend.version !== summary.version) {
          throw Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' });
        }
        if (active && !controller.signal.aborted) setInvoiced({ loading: false, data: summary, spend, spendError, error: null, scope: invoicedScope });
      } catch (error) {
        if (active && !controller.signal.aborted) setInvoiced({ loading: false, data: null, spend: null, spendError: null, error, scope: invoicedScope });
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [hasScope, companiesList, from, to, reload, supplierFrom, supplierTo, invoicedScope, eur]);

  // Paid, Committed and Open Commitment are independent measures on their own
  // versions. Open Commitment takes no dates (its summary is date-free).
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    let active = true;
    const load = async (setter, url) => {
      setter({ loading: true, data: null, error: null, scope: scopeKey });
      try {
        const data = await read(url, controller.signal);
        if (active && !controller.signal.aborted) setter({ loading: false, data, error: null, scope: scopeKey });
      } catch (error) {
        if (active && !controller.signal.aborted) setter({ loading: false, data: null, error, scope: scopeKey });
      }
    };
    const invoiceUrl = overviewSummaryUrls(scopeView, { eur });
    load(setPaid, invoiceUrl.paid);
    load(setCommitted, invoiceUrl.committed);
    load(setOpen, invoiceUrl.open);
    return () => { active = false; controller.abort(); };
  }, [hasScope, companiesList, from, to, reload, scopeKey, eur]);

  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    let active = true;
    fiscalController.current = controller;
    setFiscal({ loading: true, loadingMore: false, data: null, error: null, scope: scopeKey });
    readFiscalPage(companiesList, 0, null, controller.signal)
      .then((first) => {
        if (active && !controller.signal.aborted) setFiscal({ loading: false, loadingMore: false, data: first, error: null, scope: scopeKey });
      })
      .catch((error) => {
        if (active && !controller.signal.aborted) setFiscal({ loading: false, loadingMore: false, data: null, error, scope: scopeKey });
      });
    return () => {
      active = false;
      controller.abort();
      if (fiscalController.current === controller) fiscalController.current = null;
    };
  }, [hasScope, companiesList, reload, scopeKey]);

  // PO counts by company and vendor rows: bounded entity reads (200 rows),
  // counts only, service publication coverage dates (dashboard dates do not
  // apply). Vendor names are withheld by the service for roles that may not
  // see them because no $select asks for vendor_name.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    let active = true;
    setPoCompanies({ loading: true, data: null, error: null, scope: scopeKey });
    const url = `${PO_COUNTS}Companies?companies=${encodeURIComponent(companiesList)}`
      + `&$select=version,company_code,date_from,date_to,po_headers,po_lines`
      + `&$orderby=company_code&$top=${ENTITY_PAGE}&$skip=0`;
    readEntity(url, controller.signal)
      .then((data) => { if (active && !controller.signal.aborted) setPoCompanies({ loading: false, data, error: null, scope: scopeKey }); })
      .catch((error) => { if (active && !controller.signal.aborted) setPoCompanies({ loading: false, data: null, error, scope: scopeKey }); });
    return () => { active = false; controller.abort(); };
  }, [hasScope, companiesList, reload, scopeKey]);

  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    let active = true;
    setPoVendors({ loading: true, data: null, error: null, scope: scopeKey });
    readEntity(supplierRankUrl(PO_COUNTS, companiesList, ENTITY_PAGE), controller.signal)
      .then((data) => { if (active && !controller.signal.aborted) setPoVendors({ loading: false, data, error: null, scope: scopeKey }); })
      .catch((error) => { if (active && !controller.signal.aborted) setPoVendors({ loading: false, data: null, error, scope: scopeKey }); });
    return () => { active = false; controller.abort(); };
  }, [hasScope, companiesList, reload, scopeKey]);

  async function loadMoreFiscal() {
    const controller = fiscalController.current;
    if (!fiscal.data?.more || fiscal.data.version === null || fiscal.loadingMore || !controller || controller.signal.aborted) return;
    setFiscal((current) => ({ ...current, loadingMore: true, error: null }));
    try {
      const next = await readFiscalPage(companiesList, fiscal.data.rows.length, fiscal.data.version, controller.signal);
      if (!controller.signal.aborted) {
        setFiscal((current) => (current.data && current.scope === scopeKey && current.data.version === next.version
          ? { ...current, data: { ...current.data, rows: [...current.data.rows, ...next.rows], more: next.more }, loadingMore: false }
          : current));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setFiscal((current) => ({
          ...current,
          loading: false,
          loadingMore: false,
          data: isVersionError(error) ? null : current.data,
          error,
        }));
      }
    }
  }

  function refresh() { setReload((value) => value + 1); }

  function narrowSupplier(range) { setSupplierRange({ ...range, scope: scopeKey }); }
  function clearSupplierNarrow() { setSupplierRange(null); }

  return {
    reload,
    refresh,
    scopeKey,
    hasScope,
    view: scopeView,
    companies,
    invoiced: forScope(invoiced, invoicedScope, { spend: null, spendError: null }),
    paid: forScope(paid, scopeKey),
    committed: forScope(committed, scopeKey),
    open: forScope(open, scopeKey),
    fiscal: forScope(fiscal, scopeKey, { loadingMore: false }),
    poCompanies: forScope(poCompanies, scopeKey),
    poVendors: forScope(poVendors, scopeKey),
    supplierRange: activeSupplierRange,
    narrowSupplier,
    clearSupplierNarrow,
    loadMoreFiscal,
    eurMixed,
    eurRateTypes: eurTypes,
    eurRefreshed,
    isUnpublishedError,
  };
}

export default useOverviewData;
