// HANA answers a plain SQL string with upper-case column names, except for an alias written in double quotes (it keeps that case).
// SQLite gives every name as written. `hanaCase(db)` makes a test database behave like HANA in that respect, so a suite can run against
// both (JOD_TEST_HANA_CASE=1). CQN queries (SELECT.from(...)) are not touched: HANA keeps the model's element names for those.
export function hanaCase(db) {
  const original = db.run;
  // A plain function that forwards `this`: inside db.tx the same method is called on the transaction, and must stay on it.
  db.run = async function (...args) {
    const result = await original.apply(this, args);
    const sql = args[0];
    if (typeof sql !== 'string' || !/^\s*SELECT\s/i.test(sql) || !Array.isArray(result)) return result;
    return result.map((row) => (row && typeof row === 'object'
      ? Object.fromEntries(Object.entries(row).map(([k, v]) => [sql.includes(`"${k}"`) ? k : k.toUpperCase(), v]))
      : row));
  };
  return db;
}

export const hanaCaseOn = process.env.JOD_TEST_HANA_CASE === '1';
