// The read rules every measure's service shares, so a new measure does not copy them: the caller must
// name the companies (scope.ts), reads are on the measure's live version only (or refused if the view is on an
// older one), names are withheld from roles that may not see them, and each read leaves an audit row.
//
// A measure's rows are told apart by measure: its MART view is specific to it (joined to Versions on the
// measure name, as db/mart.cds does for Invoiced), or the entity has a `measure` column, which is filtered
// here and in the export, because version numbers are counted per measure.
import cds from '@sap/cds';
import { recordRead } from './audit.ts';
import { checkRateType, eurState, isEurView, rateType } from './eur-read.ts';
import { bindMeasure, needsMeasureFilter, unmarkedName } from './measure-source.ts';
import { chosenCompanies, limit, namesAllowed, refuse } from './scope.ts';
import { isUnsupportedRankingFunction } from './query-options.ts';
import { checkVersion, liveVersion } from './summary.ts';

// Whether a query, at any depth, carries a free-text search: it looks in every text column, names included.
const searches = (node: unknown): boolean => Array.isArray(node) ? node.some(searches)
  : !!node && typeof node === 'object' && ('search' in node || Object.values(node).some(searches));

// Whether a query, at any depth, asks for a later page (`$skip`, `$skiptoken`, `$apply=skip`): it continues
// rows already on screen, so it has to say which version they came from.
const pages = (node: unknown): boolean => Array.isArray(node) ? node.some(pages)
  : !!node && typeof node === 'object'
    && (Number((node as any).limit?.offset?.val) > 0 || Object.values(node).some(pages));

// CAP represents OData data aggregation transformations such as `topcount` as CQN functions. This
// ranking shape is not supported by our SQL path; forwarding it lets a database error (including
// SQL details) escape as a server failure. Reject it before any company/version lookup, audit
// write, or data query.
function refuseUnsupportedQueryShapes(req: any): void {
  const containsUnsupportedFunction = (node: unknown): boolean => Array.isArray(node) ? node.some(containsUnsupportedFunction)
    : !!node && typeof node === 'object'
      && (isUnsupportedRankingFunction((node as any).func) || Object.values(node).some(containsUnsupportedFunction));
  if (containsUnsupportedFunction(req.query?.SELECT)) {
    refuse(400, 'This OData query shape is not supported', 'UnsupportedQueryShape');
  }
}

// Every column a query mentions: selected, filtered, sorted, grouped, or tested inside a step of a path
// (a read by key, `Lines(name='x')`, is a filter written on the step of the source).
function mentioned(node: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((item) => mentioned(item, found));
  else if (node && typeof node === 'object') {
    const { ref } = node as { ref?: unknown };
    if (Array.isArray(ref) && typeof ref[0] === 'string') found.add(ref[0]);
    // A step that is an object ({ id, where }) carries its own predicates; a name step is already counted.
    for (const [key, value] of Object.entries(node)) {
      mentioned(key === 'ref' && Array.isArray(value) ? value.filter((step) => typeof step === 'object') : value, found);
    }
  }
  return found;
}

// A read that follows an association (an expand, an inline, a path or exists in a filter, sort or column) reaches rows of another
// entity that the company, version, measure and name rules above were not applied to, so it is refused. A
// measure that needs one reads the other entity through its own scoped service instead.
function refuseTraversal(req: any): void {
  const elements = req.target?.elements ?? {};
  const links = new Set(Object.keys(elements).filter((name) => elements[name].isAssociation || elements[name].type === 'cds.Association' || elements[name].type === 'cds.Composition'));
  const follows = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(follows);
    if (!node || typeof node !== 'object') return false;
    const { ref, expand, inline, from } = node as { ref?: unknown[]; expand?: unknown; inline?: unknown; from?: { ref?: unknown[] } };
    if (expand || inline) return true;
    // Navigation in the source (`Heads(1)/link` is from `[Heads, link]`): the rules would filter the rows
    // arrived at, not the row navigated from, so its company and version would go unchecked.
    if ((from?.ref?.length ?? 0) > 1) return true;
    // Any path that starts at an association, however short (`exists link`) and whether its first step is a
    // name or a step with a filter of its own (`link[x = 1]`, an object): it tests or returns the other entity.
    if (Array.isArray(ref) && ref.length && links.has(typeof ref[0] === 'string' ? ref[0] : (ref[0] as { id?: string })?.id ?? '')) return true;
    return Object.values(node).some(follows);
  };
  if (follows(req.query.SELECT)) refuse(400, 'Reads that follow an association are not available on this service');
}

// An amount is in the currency its `@jod.currency` column says, so adding, averaging or comparing amounts
// means nothing unless the rows are grouped by that column (80 BHD and 100 JPY are not 180). Counting is
// fine. An aggregate over the result of another query (a chained `$apply`) cannot be traced back to its
// currency, so it is refused too when amounts are involved.
const TOTALS = new Set(['sum', 'min', 'max', 'avg', 'average']);

function refuseMixedTotals(req: any): void {
  const elements = req.target?.elements ?? {};
  const amounts = Object.keys(elements).filter((name) => elements[name]['@jod.currency']);
  const whole = mentioned(req.query.SELECT);
  if (!amounts.some((name) => whole.has(name))) return;

  // The query and every query nested in it.
  const queries = (node: any): any[] => Array.isArray(node) ? node.flatMap(queries)
    : node && typeof node === 'object' ? [...(node.SELECT ? [node.SELECT] : []), ...Object.values(node).flatMap(queries)] : [];
  // The total functions a query applies itself, not those of the queries nested in it.
  const totals = (node: any): any[] => Array.isArray(node) ? node.flatMap(totals)
    : node && typeof node === 'object' && !node.SELECT
      ? [...(TOTALS.has(String(node.func).toLowerCase()) ? [node] : []), ...Object.values(node).flatMap(totals)] : [];

  for (const select of [req.query.SELECT, ...queries(req.query.SELECT)]) {
    const grouped = new Set((select.groupBy ?? []).map((column: any) => column.ref?.[0]));
    for (const total of totals([select.columns, select.having, select.orderBy])) {
      if (!select.from?.ref) refuse(400, 'A total of totals is not available where amounts are involved');
      for (const name of mentioned(total.args)) {
        const currency = elements[name]?.['@jod.currency'];
        if (!elements[name]) refuse(400, `${name} cannot be totalled here: group the amounts by their currency in one step`);
        if (currency && !grouped.has(currency)) refuse(400, `Group by ${currency} to total ${name}: amounts in different currencies are not added`);
      }
    }
  }
}

// Whether a column is worked out in the view it is read from or in any view below it: CAP's search leaves it out.
const calculated = (query: any, name: string): boolean => !!query
  && (!!query.SELECT?.columns?.some((column: any) => column.xpr && column.as === name) || calculated(query._target?.query, name));

// The text columns a search may look in for a role that may not see names: CAP's own default, less the names.
export const searchedColumns = (target: any): string[] => Object.values<any>(target.elements)
  .filter((element) => element.type === 'cds.String' && !element['@jod.name'] && !element['@cds.api.ignore']
    && !element.virtual && !element.value && !calculated(target.query, element.name))
  .map((element) => element.name);

// A free-text search looks in every text column. For a role that may not see names it is rewritten as a condition
// on the other text columns (the default of CAP's own search, less the names), so a name matches nothing: not in
// the rows, not in a count of them. A grouped query is left to CAP, which searches only the columns the query
// itself names, and none of those is a name (checked by the caller). Any other shape of search is refused.
function searchWithoutNames(select: any, target: any): void {
  if (select.groupBy) return;
  const refs = searchedColumns(target).map((name) => ({ ref: [name] }));
  if (!refs.length) refuse(403, 'Search is not available to your role here');
  const term = select.search.length === 1 && 'val' in select.search[0] ? select.search[0] : { xpr: select.search };
  const found = { func: 'search', args: [refs.length === 1 ? refs[0] : { list: refs }, term] };
  select.where = select.where?.length ? [{ xpr: select.where }, 'and', found] : [found];
  delete select.search;
}

// Names are for the roles that may see them (scope.ts), the same rule as in the export: a column marked
// `@jod.name` is left out of a read that asks for everything, and a read that names one is refused,
// whether it selects, filters or sorts by it (a filter would show the value by what it matches). A free-text
// search skips the name columns. The whole query is scanned, at any depth, so a nested `$apply` is no way
// round it.
function withholdNames(req: any): void {
  const elements = req.target?.elements ?? {};
  const names = Object.keys(elements).filter((name) => elements[name]['@jod.name']);
  if (!names.length || namesAllowed(req.user)) return;
  const select = req.query.SELECT;
  const { search, ...rest } = select;
  if (names.some((name) => mentioned(select).has(name)) || searches(rest) || (search && !select.from?.ref)) {
    refuse(403, 'Names are not available to your role');
  }
  if (search) searchWithoutNames(select, req.target);
  if (!select.columns || select.columns.includes('*')) {
    // Only the wildcard is spelled out; anything listed beside it ($compute results) stays, checked above.
    const listed = new Set((select.columns ?? []).map((column: any) => column.as ?? column.ref?.[0]));
    const visible = Object.keys(elements)
      .filter((name) => !names.includes(name) && !elements[name].isAssociation && !listed.has(name))
      .map((name) => ({ ref: [name] }));
    select.columns = (select.columns ?? ['*']).flatMap((column: unknown) => (column === '*' ? visible : [column]));
  }
}

// The names of the fields a parsed condition mentions. Names come from the model (CAP refuses unknown ones), never values.
function referenced(condition: any): string[] {
  if (Array.isArray(condition)) return condition.flatMap(referenced);
  if (!condition || typeof condition !== 'object') return [];
  if (Array.isArray(condition.ref)) return condition.ref.filter((part: unknown) => typeof part === 'string');
  return Object.values(condition).flatMap(referenced);
}

export function scopeReads(service: any, measure: string, subject: string): void {
  if (service.name) bindMeasure(service.name, measure);
  // '*' so an entity added later is scoped without anyone remembering to.
  service.before('READ', '*', async (req: any) => {
    // First, before anything is read: a refused query touches no data and leaves no audit row.
    refuseUnsupportedQueryShapes(req);
    refuseTraversal(req);
    refuseMixedTotals(req);
    // As in the export: an entity with a name column nobody marked is set up wrongly, and nobody reads it.
    const elements = req.target?.elements ?? {};
    const unmarked = unmarkedName(elements, Object.keys(elements));
    if (unmarked) throw new Error(`${unmarked} looks like a name but is not marked @jod.name`);
    const db = (cds as any).db;
    // req.req is this request's own HTTP request, also for one inside a $batch.
    const companies = await chosenCompanies(db, req.user.id, req.req?.query.companies);
    const live = await liveVersion(db, companies, measure);
    // A view that pages stays on the version it started with: `expected_version` is the one on screen, and a
    // newer live version is 409 so the user is asked to refresh. A first page may leave it out and reads the
    // live version; a later page may not, or a publish in between would mix two versions unnoticed.
    const expected = req.req?.query.expected_version;
    if (expected === undefined && pages(req.query.SELECT)) {
      refuse(400, 'expected_version is required for a later page: the version the first page came from');
    }
    checkVersion(live, expected);
    // EUR rows are held to the administrator's rate type: the caller cannot choose another (their own filter on it
    // only narrows to nothing). A page says which type it shows, and a later page has to.
    let eurType: string | undefined;
    if (isEurView(req.target?.name)) {
      if (!elements.rate_type) throw new Error(`${req.target.name} has EUR rows without a rate_type column`);
      const type = await rateType(db);
      const shown = req.req?.query.expected_rate_type;
      if ((shown === undefined || shown === '') && pages(req.query.SELECT)) {
        refuse(400, 'expected_rate_type is required for a later page: the rate type the first page came from');
      }
      checkRateType(shown, type);
      await eurState(db, measure, live.version, type);
      eurType = type;
    }
    // Taken before the company and version limits are added: the fields the caller themself filtered on.
    const filtered = referenced(req.query.SELECT.where);
    // Only the companies the live version holds: an authorised company it has no data for is not read.
    limit(req.query, 'company_code', live.published);
    limit(req.query, 'version', [live.version]);
    if (eurType) limit(req.query, 'rate_type', [eurType]);
    if (needsMeasureFilter(req.target, measure)) limit(req.query, 'measure', [measure]);
    withholdNames(req);
    // Named with its service, as an export is: two services may each have a Lines.
    await recordRead(db, req.user.id, service.name ? `${service.name}.${subject}` : subject, req.req.url, filtered);
  });
}
