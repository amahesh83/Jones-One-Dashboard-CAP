// The only place that sends SQL text to the database. Everything else uses CAP query objects (cds.ql), or goes through these helpers.
//
// Why: HANA answers a SQL string with UPPER-CASE column names (an alias written in double quotes keeps its case); SQLite, which every
// unit test uses, answers with the names as written. A caller that read `row.k0` worked in every test and got `undefined` on HANA, so
// every slice was keyed on the text "undefined" (first jod-dev run, 15 Dec 2026). Each helper therefore says which columns it expects
// and throws when a row does not have them, so a mismatch is an error and never a silent `undefined`.
// test/sql-text.test.js fails the build when SQL text is sent from anywhere else.

type Row = Record<string, unknown>;

function need(row: Row, columns: string[], sql: string): void {
  for (const column of columns) {
    if (!(column in row)) throw new Error(`The database answered without column ${column} (it has ${Object.keys(row).join(', ') || 'none'}) for: ${sql.slice(0, 120)}`);
  }
}

/** SELECT whose aliases are written in lower case WITHOUT quotes (`AS k0`). Returns rows with lower-case keys, whatever the database does. */
export async function selectRows(db: any, sql: string, columns: string[]): Promise<Row[]> {
  const rows: Row[] = await db.run(sql);
  return rows.map((row) => {
    const lower = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
    need(lower, columns, sql);
    return lower;
  });
}

/** SELECT whose aliases are written in double quotes (`AS "company_code"`), so both databases keep their case. Keys are returned as written. */
export async function selectQuoted(db: any, sql: string, columns: string[]): Promise<Row[]> {
  for (const column of columns) if (!sql.includes(`"${column}"`)) throw new Error(`Column ${column} is not quoted in the SQL text: HANA would return it in capitals`);
  const rows: Row[] = await db.run(sql);
  for (const row of rows) need(row, columns, sql);
  return rows;
}

/** A SELECT COUNT(*) (or any single-number SELECT): the first value of the first row, whatever its column is called. */
export async function selectCount(db: any, sql: string): Promise<number> {
  const rows: Row[] = await db.run(sql);
  const value = Object.values(rows[0] ?? {})[0];
  if (value === undefined || value === null || !Number.isFinite(Number(value))) throw new Error(`The count query returned no number: ${sql.slice(0, 120)}`);
  return Number(value);
}

/** INSERT ... SELECT, DELETE and other statements that return no rows. */
export async function execSql(db: any, sql: string): Promise<void> {
  await db.run(sql);
}

/** The column names of a source relation, from at most one discarded row. An empty relation has no row keys, so the
 *  expected columns are checked with an empty SELECT instead (and one by one to name every missing column). */
export async function sourceColumns(db: any, relation: string, expected: string[]): Promise<string[]> {
  if (!expected.length) return [];
  const rows: Row[] = await db.run(`SELECT * FROM ${relation} LIMIT 1`);
  if (rows.length) return Object.keys(rows[0] ?? {});
  for (const column of expected) if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(column)) throw new Error(`Column is not a plain name: ${column}`);
  try {
    await db.run(`SELECT ${expected.join(', ')} FROM ${relation} WHERE 1=0`);
    return expected;
  } catch {
    const found: string[] = [];
    for (const column of expected) {
      try {
        await db.run(`SELECT ${column} FROM ${relation} WHERE 1=0`);
        found.push(column);
      } catch {
        // missing on the source; the caller reports every one it finds
      }
    }
    return found;
  }
}
