// Group currency EUR for incomplete invoice origin (decisions 37 and 38): the Action centre and the
// Finance & Payables area page read IncompleteOriginService.GroupsEur beside Coverage, pinned to one
// version and to the administrator's rate type. Nothing is converted, added or defaulted in the browser.
// A missing origin has no amount; a line without a rate makes its total incomplete, never zero.
export const ORIGIN_EUR_SERVICE = 'odata/v4/incomplete-origin/';
export const ORIGIN_EUR_PAGE = 200;
export const ORIGIN_EUR_COVERAGE_COLUMNS = Object.freeze([
  'version', 'company_code', 'basis', 'currency', 'source_rows',
]);
export const ORIGIN_EUR_GROUP_COLUMNS = Object.freeze([
  'version', 'company_code', 'rate_type', 'metric_revision', 'expected_origins', 'missing_origins',
  'po_total', 'non_po_total', 'currency', 'lines', 'lines_without_rate', 'eur_status',
]);

const encoded = (value) => encodeURIComponent(String(value));
const pin = (version) => (version === null || version === undefined ? '' : `&expected_version=${encoded(version)}`);

export function originEurCoverageUrl(companies, skip = 0, version = null) {
  return `${ORIGIN_EUR_SERVICE}Coverage?companies=${encoded(companies)}${pin(version)}`
    + `&$select=${ORIGIN_EUR_COVERAGE_COLUMNS.join(',')}&$orderby=company_code,basis,currency`
    + `&$top=${ORIGIN_EUR_PAGE}&$skip=${skip}`;
}

export function originEurGroupsUrl(companies, skip = 0, version = null, rateType = null) {
  const expectedType = rateType ? `&expected_rate_type=${encoded(rateType)}` : '';
  return `${ORIGIN_EUR_SERVICE}GroupsEur?companies=${encoded(companies)}${pin(version)}${expectedType}`
    + `&$select=${ORIGIN_EUR_GROUP_COLUMNS.join(',')}&$orderby=company_code,rate_type`
    + `&$top=${ORIGIN_EUR_PAGE}&$skip=${skip}`;
}

export function originEurProbeUrl(companies) {
  return `${ORIGIN_EUR_SERVICE}GroupsEur?companies=${encoded(companies)}&$select=version,rate_type&$top=1`;
}

// AUD-57: nothing is asked of the EUR probe while incomplete-origin has no published data. `published`
// is null until the measures list answers, so the probe waits rather than asking early; `unpublished`
// lets the control say why Group EUR is unavailable without a request.
export function originEurProbeRequest(companies, published) {
  if (!companies) return { url: null, unpublished: false };
  if (published === true) return { url: originEurProbeUrl(companies), unpublished: false };
  return { url: null, unpublished: published === false };
}

async function readJson(fetchImpl, url, signal) {
  const response = await fetchImpl(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

async function readAll(entity, companies, version, rateType, signal, fetchImpl) {
  let rows = [];
  let expected = version;
  let expectedType = rateType;
  let pageVersion = null;
  let more = true;
  while (more) {
    const url = entity === 'Coverage'
      ? originEurCoverageUrl(companies, rows.length, expected)
      : originEurGroupsUrl(companies, rows.length, expected, expectedType);
    const data = await readJson(fetchImpl, url, signal);
    const value = data?.value;
    if (!Array.isArray(value)) throw new Error(`The service returned an invalid ${entity} response.`);
    const rowVersion = expected ?? value[0]?.version ?? null;
    if (value.some((row) => row.version !== rowVersion) || (value.length && rowVersion === null)) {
      throw Object.assign(new Error(`The service returned ${entity} rows from different or unknown versions.`), {
        status: 409, code: 'VersionChanged',
      });
    }
    if (entity === 'GroupsEur') {
      const types = new Set(value.map((row) => row.rate_type));
      if (types.size > 1 || (value.length && expectedType && value[0].rate_type !== expectedType)) {
        throw Object.assign(new Error('The EUR rate type changed while the groups were read.'), {
          status: 409, code: 'RateTypeChanged',
        });
      }
      if (value.length && !expectedType) expectedType = value[0].rate_type;
    }
    rows = rows.concat(value);
    if (expected === null) expected = rowVersion;
    pageVersion = rowVersion;
    more = value.length === ORIGIN_EUR_PAGE;
  }
  return { rows, version: expected ?? pageVersion, rateType: expectedType };
}

// Coverage first pins GroupsEur to the same publication version; when Coverage is empty GroupsEur
// supplies the version and Coverage is read again pinned to it. `expectedRateType` is the type shown
// before a refresh, so a changed administrator setting is refused (409 RateTypeChanged) rather than mixed.
export async function readOriginEur(companies, signal, { expectedRateType = null, fetchImpl = fetch } = {}) {
  let coverage = await readAll('Coverage', companies, null, null, signal, fetchImpl);
  let version = coverage.version;
  let groups;
  if (version !== null && version !== undefined) {
    groups = await readAll('GroupsEur', companies, version, expectedRateType, signal, fetchImpl);
  } else {
    groups = await readAll('GroupsEur', companies, null, expectedRateType, signal, fetchImpl);
    version = groups.version;
    if (version !== null && version !== undefined) {
      coverage = await readAll('Coverage', companies, version, null, signal, fetchImpl);
    }
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and EUR groups did not come from the same publication version.'), {
      status: 409, code: 'VersionChanged',
    });
  }
  return { version: version ?? groups.version, coverage: coverage.rows, groups: groups.rows, rateType: groups.rateType };
}

// What one origin's cell of an EUR group shows. A missing origin is no amount (`missing`). A present
// origin is incomplete when any line lacks a rate or its converted part is null; it is never zero or 1.
export function originEurField(row, origin) {
  const missing = String(row?.missing_origins ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  if (missing.includes(origin)) return { missing: true, state: 'missing', value: null, linesWithoutRate: 0 };
  const raw = origin === 'PO' ? row?.po_total : row?.non_po_total;
  const linesWithoutRate = Number(row?.lines_without_rate) || 0;
  const empty = raw === null || raw === undefined || raw === '';
  const incomplete = linesWithoutRate > 0 || empty || row?.eur_status === 'incomplete' || row?.eur_status === 'none';
  return {
    missing: false, state: incomplete ? 'incomplete' : 'ready',
    value: empty ? null : String(raw), linesWithoutRate,
  };
}

export function originEurRateNote(row) {
  const count = Number(row?.lines_without_rate) || 0;
  if (!count) return null;
  return `${count} ${count === 1 ? 'line has' : 'lines have'} no EUR rate`;
}
