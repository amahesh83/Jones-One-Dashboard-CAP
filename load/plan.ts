// The slice plan for the app loader (build plan 3.2). A slice is one request to the source: a literal filter on one
// SAP table that returns a few thousand rows. Full and delta loads differ only in how this list is made (design note,
// docs/delta-load-design-2026-12-14.md section 12); this file makes the full FY list the owner approved on 14 Dec 2026.
//
// Why each table is cut the way it is: docs/qas-fy2025-source-counts-2026-12-14.md section 7 (proven on QAS) and
// docs/runbooks/pilot-reconciliation (EKBE by its own posting year, older POs by key list).

export interface Slice {
  label: string;
  /** Literal predicate. It names only columns that exist both in the source and in RAW, so RAW can be counted with it. */
  where: string;
  /** Smaller slices for the same rows, used when the agent runs out of memory. Missing means the slice cannot shrink. */
  split?: () => Promise<Slice[]>;
}

export interface Plan {
  table: string;
  /** Rows that a slice fetched only because it was wider than the key set are removed with this predicate (on RAW). */
  keep?: (c: Ctx) => string;
  slices: (c: Ctx) => Promise<Slice[]>;
  /** A table that cannot be empty when this parent table (loaded earlier in the same load) has rows: the load fails if it ends up empty.
   *  It stops a keyed child from passing the count check with 0 = 0 after slicing on nothing. */
  needs?: string;
  /** A table no report can do without: the load fails if it ends up empty. */
  nonEmpty?: true;
}

export interface Ctx {
  load_id: string;
  client: string;
  year: string;
  /** Reads RAW of this load (never the source). */
  /** Reads RAW with SQL text; `columns` are the lower-case aliases the caller needs (see load/sql.ts: a missing one is an error). */
  read: (sql: string, columns: string[]) => Promise<Record<string, unknown>[]>;
  /** Largest number of key values in one IN list. */
  listSize: number;
  /** Days of posting dates in one EKBE slice. */
  windowDays: number;
  /** Canary load: only this company code, and only the first month of EKBE. A dry run of every code path on a small part of the data. */
  company?: string;
  accountGroups?: AccountGroups;
}

/** The account groups that mark group companies, set in the deployment (`jod.load.accountGroups`), never in the code. */
export interface AccountGroups { supplier?: string[]; customer?: string[] }

/** New columns the load can do without: one the source does not have is loaded empty and named in the load log. Every
 *  other column is required, and a missing one stops the load before anything is copied. */
export const OPTIONAL_COLUMNS: Record<string, string[]> = {
  T001: ['LAND1'],
  LFA1: ['LAND1', 'KUNNR'],
  KNA1: ['LAND1'],
  BKPF: ['BKTXT', 'BLDAT', 'TCODE', 'HWAE2', 'CURT2', 'KURS2'],
  BSIK: ['DMBE2', 'MWST2'],
  BSAK: ['DMBE2', 'MWST2'],
  AUSP: ['DATUV'],
  BSEG_TEXT: ['SGTXT'],
  PRPS: ['BELKZ', 'FAKKZ', 'LOEVM'],
  SETHEADER: ['SETTYPE'],
  SETNODE: ['SEQNR'],
  SETLEAF: ['SEQNR'],
  CSKU: ['LTEXT'],
};

const VALUE = /^[A-Za-z0-9]+$/;
/** A key value goes into SQL text as a literal, so it must be plain letters and digits (also keeps LIKE free of wildcards). */
export function lit(value: unknown): string {
  const text = String(value ?? '');
  if (!VALUE.test(text)) throw new Error(`Key value is not plain letters and digits: ${JSON.stringify(text).slice(0, 40)}`);
  return `'${text}'`;
}
/** A literal for an exact comparison only (never LIKE): any text, with its quotes doubled. For customer numbers, which
 *  may hold signs that `lit` refuses. */
export const quoted = (value: unknown): string => `'${String(value ?? '').replaceAll("'", "''")}'`;
/** Raise this whenever the planner's slice rules change in a way that makes a half-finished load unsafe to carry on. It is part of the
 *  load-plan signature, so a load cut off by an older planner (for example the first HANA run, whose key slices were all 'undefined') can
 *  never be resumed. Bumped to 3 for the SAPPCE_TDPC21 AMT_DOCCUR_GROSS RAW column, and to 4 for the EKKN
 *  account-assignment RAW columns: planSignature hashes only the table list, so the bump stops a load
 *  without those columns from being resumed or reused; to 5 for the intercompany and group-currency columns and tables;
 *  to 6 for the project tables PROJ, PRPS and RPSCO and the cost element groups and names. */
export const PLANNER_VERSION = 6;
/** A RAW table that holds only some columns or rows of an SAP table with another name. */
export const SOURCE_TABLE: Record<string, string> = { BSEG_TEXT: 'BSEG' };
/** The SAP classification characteristic that marks a supplier as internal. A constant: it is never built from data. */
const FLAG_CHARACTERISTIC = 'Z_INTERNAL_VENDOR';
export const rawTable = (table: string): string => `jod_raw_${table}`;

/** A key value read back from RAW. A missing one (a column the read did not return) must stop the load: `String(undefined)` is the text
 *  "undefined", which passes `lit` and would make every later slice filter on a key that matches nothing (found on the first HANA run). */
export function keyValue(row: Record<string, unknown>, column: string): string {
  const value = row[column];
  if (value === undefined || value === null) throw new Error(`The planner read a row without column ${column}: refusing to build slices from it`);
  return String(value);
}

const mandt = (c: Ctx): string => `MANDT = ${lit(c.client)}`;
const mandtYear = (c: Ctx): string => `${mandt(c)} AND GJAHR = ${lit(c.year)}`;
const dateRange = (col: string, c: Ctx): string => `${col} BETWEEN '${c.year}0101' AND '${c.year}1231'`;
const mine = (c: Ctx): string => `load_id = '${c.load_id}'`;

export const whole = (where: (c: Ctx) => string) => async (c: Ctx): Promise<Slice[]> => [{ label: 'whole table', where: where(c) }];

/** The SAP value types of project totals the load copies: actual (cost and revenue), requisition and purchase order.
 *  They are also what makes a project active in the load year. */
const PROJECT_VALUE_TYPES = ['04', '21', '22'];
/** The only ledger and plan version of the project totals the report reads. */
const PROJECT_LEDGER = "LEDNR = '0001' AND VERSN = '000'";
/** SAP's set class for cost element groups. */
const COST_ELEMENT_GROUPS = '0102';

/** One request for all of `base`. Only if the agent runs out of memory is it cut, by the next of the `digits` digits that
 *  follow `start` in `col`, with one more part for every other value, so that the parts are together exactly the whole. */
export function byDigits(label: string, base: string, col: string, start: string, digits: number): Slice {
  const like = (prefix: string): string => `${col} LIKE '${prefix}%'`;
  const cut = (name: string, where: string, prefix: string): Slice => ({
    label: name, where,
    split: prefix.length < start.length + digits ? async () => {
      const next = [...'0123456789'].map((digit) => prefix + digit);
      const rest = [base, ...(prefix ? [like(prefix)] : []), ...next.map((p) => `NOT (${like(p)})`)].join(' AND ');
      return [...next.map((p) => cut(`${label}, ${col} ${p}`, `${base} AND ${like(p)}`, p)), { label: `${label}, ${col} ${prefix} other`, where: rest }];
    } : undefined,
  });
  return cut(label, base, start);
}

interface Key { col: string; len?: number }

/** One slice per distinct key (or key prefix) found in an already loaded parent table. A prefix slice can split into one more character. */
export function byKeys(parent: { table: string; where?: (c: Ctx) => string }, keys: Key[], base: (c: Ctx) => string) {
  return async (c: Ctx): Promise<Slice[]> => {
    const make = async (lens: (number | undefined)[]): Promise<Slice[]> => {
      const expr = (k: Key, i: number): string => lens[i] ? `SUBSTR(${k.col}, 1, ${lens[i]})` : k.col;
      const rows = await c.read(`SELECT DISTINCT ${keys.map((k, i) => `${expr(k, i)} AS k${i}`).join(', ')} FROM ${rawTable(parent.table)} ` +
        `WHERE ${mine(c)}${parent.where ? ` AND ${parent.where(c)}` : ''} ORDER BY ${keys.map((_, i) => `k${i}`).join(', ')}`, keys.map((_, i) => `k${i}`));
      return rows.map((row) => {
        const values = keys.map((_, i) => keyValue(row, `k${i}`));
        const where = [base(c), ...keys.map((k, i) => (lens[i] ? `${k.col} LIKE '${lit(values[i]).slice(1, -1)}%'` : `${k.col} = ${lit(values[i])}`))].join(' AND ');
        const last = keys.length - 1;
        const split = lens[last] && lens[last]! < 10 ? async () => {
          const deeper = [...lens]; deeper[last] = lens[last]! + 1;
          const again = await c.read(`SELECT DISTINCT SUBSTR(${keys[last].col}, 1, ${deeper[last]}) AS k FROM ${rawTable(parent.table)} ` +
            `WHERE ${mine(c)}${parent.where ? ` AND ${parent.where(c)}` : ''} AND SUBSTR(${keys[last].col}, 1, ${lens[last]}) = ${lit(values[last])} ORDER BY k`, ['k']);
          return again.map((r) => {
            const next = keyValue(r, 'k');
            return { label: `${keys[last].col} ${next}`,
              where: [base(c), ...keys.slice(0, last).map((k, i) => `${k.col} = ${lit(values[i])}`), `${keys[last].col} LIKE '${lit(next).slice(1, -1)}%'`].join(' AND ') };
          });
        } : undefined;
        return { label: keys.map((k, i) => `${k.col} ${values[i]}`).join(' '), where, split };
      });
    };
    return make(keys.map((k) => k.len));
  };
}

/** IN lists of exact key values (at most `listSize` each) taken from loaded tables; `by` makes one group per value of a second column. */
export function byList(
  spec: { col: string; by?: string; sources: { table: string; where?: (c: Ctx) => string }[]; notIn?: string; literal?: (value: string) => string },
  base: (c: Ctx) => string,
) {
  const slicesOf = (c: Ctx, by: string | null, values: string[]): Slice[] => {
    const out: Slice[] = [];
    for (let i = 0; i < values.length; i += c.listSize) {
      const part = values.slice(i, i + c.listSize);
      const make = (items: string[]): Slice => ({
        label: `${by ? `${spec.by} ${by}, ` : ''}${spec.col} ${items[0]}..${items.at(-1)}`,
        where: [base(c), ...(by ? [`${spec.by} = ${lit(by)}`] : []), `${spec.col} IN (${items.map((item) => (spec.literal ?? lit)(item)).join(', ')})`].join(' AND '),
        split: items.length > 1 ? async () => {
          const half = Math.ceil(items.length / 2);
          return [make(items.slice(0, half)), make(items.slice(half))];
        } : undefined,
      });
      out.push(make(part));
    }
    return out;
  };
  return async (c: Ctx): Promise<Slice[]> => {
    const cols = spec.by ? `${spec.by} AS g, ${spec.col} AS v` : `${spec.col} AS v`;
    const union = spec.sources.map((s) => `SELECT ${cols} FROM ${rawTable(s.table)} WHERE ${mine(c)}${s.where ? ` AND ${s.where(c)}` : ''}`).join(' UNION ');
    // DISTINCT matters: with one source there is no UNION to remove repeats, and a chain has several TDPC20 rows (a PO has several EKBE rows), so the same
    // key would sit in two neighbouring lists, the rows would load twice and the second INSERT would break the RAW key (canary on jod-dev, 15 Dec).
    const rows = await c.read(`SELECT DISTINCT g2.${spec.by ? 'g, g2.' : ''}v FROM (${union}) g2 WHERE g2.v <> ''` +
      `${spec.notIn ? ` AND g2.v NOT IN (SELECT ${spec.col} FROM ${rawTable(spec.notIn)} WHERE ${mine(c)})` : ''} ORDER BY ${spec.by ? 'g2.g, ' : ''}g2.v`, spec.by ? ['g', 'v'] : ['v']);
    const groups = new Map<string, Set<string>>();
    for (const row of rows) {
      const key = spec.by ? keyValue(row, 'g') : '';
      // add, never `[...old, x]`: copying the list for every row is quadratic (about 66,000 PO numbers = billions of copies, and the
      // first HANA run's app was killed out of memory, exit 137, right after reading that list).
      const value = keyValue(row, 'v');
      const set = groups.get(key);
      if (set) set.add(value); else groups.set(key, new Set([value]));   // a Set keeps the first-seen order, which is the sorted order, and drops repeats
    }
    return [...groups].flatMap(([by, values]) => slicesOf(c, spec.by ? by : null, [...values]));
  };
}

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
const dayMs = (iso: string): number => Date.UTC(+iso.slice(0, 4), +iso.slice(4, 6) - 1, +iso.slice(6, 8));

/** Posting-date windows inside the year, plus one slice for each side, so together they cover every row of the base filter.
 *  `sides` is off when the base filter already limits the column to the year (EBAN's ERDAT). */
export function byWindows(col: string, base: (c: Ctx) => string, sides = true) {
  return async (c: Ctx): Promise<Slice[]> => {
    const first = dayMs(`${c.year}0101`);
    const last = dayMs(`${c.year}1231`);
    const window = (from: number, to: number): Slice => ({
      label: `${col} ${isoDay(from)}..${isoDay(to)}`,
      where: `${base(c)} AND ${col} BETWEEN '${isoDay(from)}' AND '${isoDay(to)}'`,
      split: to > from ? async () => {
        const mid = from + Math.floor((to - from) / 2 / 86_400_000) * 86_400_000;
        return [window(from, mid), window(mid + 86_400_000, to)];
      } : undefined,
    });
    // A canary reads the first 31 days of the year only (every kind of slice still runs, on a small part of the data).
    const end = c.company ? Math.min(last, first + 30 * 86_400_000) : last;
    const out: Slice[] = sides && !c.company ? [{ label: `${col} before ${c.year}`, where: `${base(c)} AND ${col} < '${c.year}0101'` }] : [];
    for (let from = first; from <= end; from += c.windowDays * 86_400_000) out.push(window(from, Math.min(end, from + (c.windowDays - 1) * 86_400_000)));
    if (sides && !c.company) out.push({ label: `${col} after ${c.year}`, where: `${base(c)} AND ${col} > '${c.year}1231'` });
    return out;
  };
}

// Which documents' line text is copied: those with a supplier or customer line whose partner SAP itself marks as a group
// company (an IC number, a trading partner, the internal-vendor flag, or an account group the deployment lists), judged
// on the rows this load has just copied. Partners known only by a list kept in the app get no line text.
const icNumber = (col: string): string => `UPPER(LTRIM(${col}, '0')) LIKE 'IC%'`;
const inGroups = (col: string, groups: string[] | undefined): string =>
  (groups?.length ? ` OR ${col} IN (${groups.map(lit).join(', ')})` : ''); // an empty list adds nobody
const groupSuppliers = (c: Ctx): string =>
  `SELECT LIFNR FROM ${rawTable('LFA1')} WHERE ${mine(c)} AND (VBUND <> '' OR ${icNumber('LIFNR')}${inGroups('KTOKK', c.accountGroups?.supplier)}) ` +
  `UNION SELECT OBJEK FROM ${rawTable('AUSP')} WHERE ${mine(c)} AND ATWRT = 'Y' AND (LKENZ IS NULL OR LKENZ = '')`;
const groupCustomers = (c: Ctx): string =>
  `SELECT KUNNR FROM ${rawTable('KNA1')} WHERE ${mine(c)} AND (VBUND <> '' OR ${icNumber('KUNNR')}${inGroups('KTOKD', c.accountGroups?.customer)} ` +
  `OR LIFNR IN (${groupSuppliers(c)}))`;
// Time-sheet and controlling documents are never invoices or payments.
const businessDocument = (items: string) => (c: Ctx): string =>
  `NOT EXISTS (SELECT 1 FROM ${rawTable('BKPF')} h WHERE h.load_id = '${c.load_id}' AND h.BUKRS = ${items}.BUKRS ` +
  `AND h.BELNR = ${items}.BELNR AND h.GJAHR = ${items}.GJAHR AND h.AWTYP IN ('CATS', 'COBK'))`;
const groupDocuments = [
  ...['BSIK', 'BSAK'].map((table) => ({ table,
    where: (c: Ctx): string => `LIFNR IN (${groupSuppliers(c)}) AND ${businessDocument(rawTable(table))(c)}` })),
  ...['BSID', 'BSAD'].map((table) => ({ table,
    where: (c: Ctx): string => `KUNNR IN (${groupCustomers(c)}) AND ${businessDocument(rawTable(table))(c)}` })),
];

const valueTypes = (types: string[]): string => `WRTTP IN (${types.map(lit).join(', ')})`;
// Every WBS element of a project that has a row in the load year, also the elements with none. A canary takes only the
// projects of its own company.
const activeWbs = (c: Ctx): string =>
  `PSPHI IN (SELECT PSPHI FROM ${rawTable('PRPS')} WHERE ${mine(c)}${c.company ? ` AND PBUKR = ${lit(c.company)}` : ''} AND OBJNR IN ` +
  `(SELECT OBJNR FROM ${rawTable('RPSCO')} WHERE ${mine(c)} AND GJAHR = ${lit(c.year)} AND ${valueTypes(PROJECT_VALUE_TYPES)}))`;
const costElementGroups = (c: Ctx): string => `${mandt(c)} AND SETCLASS = '${COST_ELEMENT_GROUPS}'`;

const companies = { table: 'T001', where: (c: Ctx): string => (c.company ? `BUKRS = ${lit(c.company)}` : '1 = 1') };
const yearPos = (c: Ctx): string => dateRange('BEDAT', c);
const eachCompany = (base: (c: Ctx) => string) => byKeys(companies, [{ col: 'BUKRS' }], base);

// Order matters: a table that is sliced by keys of another table comes after it.
export const PLANS: Plan[] = [
  { table: 'T001', slices: whole(mandt) },
  { table: 'TCURX', slices: whole(() => '1 = 1') }, // client-independent: SAP's TCURX has no MANDT
  { table: 'TCURF', slices: whole(mandt) },
  { table: 'TCURR', nonEmpty: true, slices: whole(mandt) },
  { table: 'TCURV', slices: whole(mandt) },
  { table: 'TBSL', slices: whole(mandt) },
  { table: 'T074T', slices: whole(mandt) },
  // Purchasing groups: configuration, about 70 rows in QAS; whole table filtered by client.
  { table: 'T024', slices: whole(mandt) },
  { table: 'BKPF', slices: eachCompany(mandtYear) },
  { table: 'BSEG', needs: 'BKPF', slices: byKeys({ table: 'BKPF', where: (c) => `GJAHR = ${lit(c.year)}` }, [{ col: 'BUKRS' }, { col: 'BELNR', len: 6 }], mandtYear) },
  { table: 'RBKP', slices: eachCompany(mandtYear) },
  { table: 'RSEG', needs: 'RBKP', slices: byKeys({ table: 'RBKP', where: (c) => `GJAHR = ${lit(c.year)}` }, [{ col: 'BELNR', len: 6 }], mandtYear) },
  { table: 'RBCO', slices: byKeys({ table: 'RBKP', where: (c) => `GJAHR = ${lit(c.year)}` }, [{ col: 'BELNR', len: 6 }], mandtYear) },
  { table: 'BSIK', slices: eachCompany(mandtYear) },
  { table: 'BSAK', slices: eachCompany(mandtYear) },
  { table: 'BSID', slices: eachCompany(mandtYear) },
  { table: 'BSAD', slices: eachCompany(mandtYear) },
  // Material document items by material document year (MJAHR; MSEG has no posting date, BUDAT is on MKPF).
  { table: 'MSEG', slices: whole((c) => `${mandt(c)} AND MJAHR = ${lit(c.year)}`) },
  { table: 'SAPPCE_TDPC20', slices: eachCompany((c) => `${mandt(c)} AND ${dateRange('PSTNG_DATE', c)}`) },
  // Exact chain keys from the loaded TDPC20 rows: the pilot's 100-chain blocks fetched five times what it kept.
  { table: 'SAPPCE_TDPC21', slices: byList({ col: 'DPCNR', by: 'BUKRS', sources: [{ table: 'SAPPCE_TDPC20' }] }, mandt) },
  { table: 'SAPPCE_TDPC01', slices: byList({ col: 'DPCNR', by: 'BUKRS', sources: [{ table: 'SAPPCE_TDPC20' }] }, mandt) },
  // EKBE by its own posting year (PR 119: a PO-date load missed 13.2% of the invoice lines), in posting-date windows.
  { table: 'EKBE', slices: byWindows('BUDAT', mandtYear) },
  // POs dated in the year, then the older POs that the year's EKBE lines refer to, by exact key.
  { table: 'EKKO', slices: eachCompany((c) => `${mandt(c)} AND ${yearPos(c)}`) },
  { table: 'EKKO', slices: byList({ col: 'EBELN', sources: [{ table: 'EKBE' }], notIn: 'EKKO' }, mandt) },
  // PO items of the year's POs by number prefix (about 1,000 POs), cut back to those POs; older POs by exact key.
  ...['EKPO', 'EKKN', 'EKET'].flatMap((table): Plan[] => [
    {
      table,
      ...(table === 'EKPO' ? { needs: 'EKKO' } : {}),
      keep: (c) => `EBELN IN (SELECT EBELN FROM ${rawTable('EKKO')} WHERE ${mine(c)} AND ${yearPos(c)})`,
      slices: byKeys({ table: 'EKKO', where: yearPos }, [{ col: 'EBELN', len: 7 }], mandt),
    },
    { table, slices: byList({ col: 'EBELN', sources: [{ table: 'EKKO', where: (c) => `NOT (${yearPos(c)})` }] }, mandt) },
  ]),
  // All requisitions with ERDAT in the load year, client 300: bounded posting-date windows, no outside-year sides
  // because the base filter already limits ERDAT to the year.
  { table: 'EBAN', slices: byWindows('ERDAT', (c) => `${mandt(c)} AND ${dateRange('ERDAT', c)}`, false) },
  // Only suppliers that appear in the loaded year (names are admin-visible only).
  { table: 'LFA1', slices: byList({ col: 'LIFNR', sources: ['EKKO', 'RBKP', 'BSIK', 'BSAK'].map((table) => ({ table })) }, mandt) },
  { table: 'CABN', slices: whole((c) => `${mandt(c)} AND ATNAM = '${FLAG_CHARACTERISTIC}'`) },
  // No `needs`: the characteristic can exist while no supplier has a value yet.
  { table: 'AUSP', slices: byList({ col: 'ATINN', sources: [{ table: 'CABN' }] }, (c) => `${mandt(c)} AND KLART = '010' AND MAFID = 'O'`) },
  { table: 'KNA1', slices: byList({ col: 'KUNNR', sources: [{ table: 'BSID' }, { table: 'BSAD' }], literal: quoted }, mandt) },
  { table: 'SKAT', slices: byList({ col: 'KTOPL', sources: [{ table: 'T001' }] }, (c) => `${mandt(c)} AND SPRAS = 'E'`) },
  // Project costs. The project and WBS element masters have no fiscal year, so they are read whole. The project totals
  // of WBS elements (one ledger and plan version) come in two steps: first the load year, one slice (and so one count
  // check against SAP) per value type; then every earlier fiscal year of the projects active in the load year, by exact WBS element. No
  // later year is read: the load year is the last one (the owner approved the years before it).
  { table: 'PROJ', slices: async (c) => [byDigits('whole table', mandt(c), 'PSPNR', '', 8)] },
  { table: 'PRPS', needs: 'PROJ', slices: async (c) => [byDigits('whole table', mandt(c), 'PSPNR', '', 8)] },
  { table: 'RPSCO', needs: 'PRPS', slices: async (c) => PROJECT_VALUE_TYPES.map((type) =>
    byDigits(`WRTTP ${type}`, `${mandtYear(c)} AND OBJNR LIKE 'PR%' AND ${PROJECT_LEDGER} AND WRTTP = '${type}'`, 'OBJNR', 'PR', 8)) },
  { table: 'RPSCO', slices: byList({ col: 'OBJNR', sources: [{ table: 'PRPS', where: activeWbs }] },
    (c) => `${mandt(c)} AND GJAHR < ${lit(c.year)} AND ${PROJECT_LEDGER} AND ${valueTypes(PROJECT_VALUE_TYPES)}`) },
  // Cost element groups (configuration that Accounting maintains: every group of the client, so that no group name is
  // written here) and the English names of the cost elements of the loaded companies' charts of accounts.
  { table: 'SETHEADER', slices: whole(costElementGroups) },
  { table: 'SETHEADERT', slices: whole((c) => `${costElementGroups(c)} AND LANGU = 'E'`) },
  { table: 'SETNODE', slices: whole(costElementGroups) },
  { table: 'SETLEAF', slices: whole(costElementGroups) },
  { table: 'CSKU', slices: byList({ col: 'KTOPL', sources: [{ table: 'T001' }] }, (c) => `${mandt(c)} AND SPRAS = 'E'`) },
  // Last: it chooses its documents from the rows of the tables above.
  { table: 'BSEG_TEXT', slices: byList({ col: 'BELNR', by: 'BUKRS', sources: groupDocuments }, mandtYear) },
];
