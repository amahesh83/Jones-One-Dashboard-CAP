import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// SQL text may only be sent through load/sql.ts, which knows that HANA upper-cases column names and checks every row for the columns it
// needs. Anywhere else, use CAP query objects (cds.ql). See the header of load/sql.ts for the bug this prevents.
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const files = ['load', 'srv', 'setup', 'db'].flatMap((d) => { try { return walk(d); } catch { return []; } }).filter((f) => /\.(ts|js|mjs)$/.test(f)).filter((f) => f !== 'load/sql.ts');
// db.run(`...`), tx.run('...'), and db.run(sql) with a plain variable.
const SQL_TEXT = /\.run\(\s*(`|'|"|sql\b)/;

// Strip `--` comments outside single-quoted string literals ('' is an escaped quote), so a `--`
// inside a literal is not treated as a comment start and the rest of that line is kept.
const stripSqlComments = (text) => {
  let sql = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      sql += ch;
      if (ch === "'") {
        if (text[i + 1] === "'") { sql += text[i + 1]; i++; } else inString = false;
      }
    } else if (ch === "'") {
      inString = true;
      sql += ch;
    } else if (ch === '-' && text[i + 1] === '-') {
      while (i < text.length && text[i] !== '\n') i++;
      if (i < text.length) sql += '\n';
    } else {
      sql += ch;
    }
  }
  return sql;
};

// Count parentheses outside single-quoted string literals ('' is an escaped quote).
const parenCounts = (sql) => {
  let open = 0;
  let close = 0;
  let inString = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inString) {
      if (ch === "'") {
        if (sql[i + 1] === "'") i++; else inString = false;
      }
    } else if (ch === "'") {
      inString = true;
    } else if (ch === '(') {
      open++;
    } else if (ch === ')') {
      close++;
    }
  }
  return { open, close };
};

test('SQL text is sent only through load/sql.ts', () => {
  const offenders = [];
  for (const file of files) {
    // The whole file, not line by line: `db.run(` may be followed by a line break before the SQL text starts.
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(new RegExp(SQL_TEXT, 'g'))) {
      const line = text.slice(0, match.index).split('\n').length;
      offenders.push(`${file}:${line}: ${text.slice(match.index, match.index + 60).replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(offenders, [], 'send SQL text through selectRows, selectQuoted, selectCount or execSql from load/sql.ts');
});

test('the guard itself recognises the shapes it is meant to stop', () => {
  for (const bad of ['await db.run(`SELECT 1`)', "await tx.run('DELETE FROM x')", 'await db.run(sql)', 'await db.run(\n    `SELECT 1`)', "await tx.run(\n  'DELETE FROM x')"]) assert.match(bad, SQL_TEXT, bad);
  for (const fine of ['await db.run(SELECT.from(x))', 'await selectCount(db, `SELECT COUNT(*) AS n`)', 'await tx.run(INSERT.into(x))']) assert.doesNotMatch(fine, SQL_TEXT, fine);
});

test('PO-history reference SQL is scoped to the loader event year (single-year scope)', () => {
  // Owner decision 17 Dec 2026: the app loads EKBE by GJAHR = load year (load/plan.ts:63,187), so the
  // reference relations feeding the history-currency (BAD) rollup must read the same scoped input.
  for (const f of ['20-po-hist.sql', '62-event-basis.sql']) {
    const text = readFileSync(new URL(`../docs/test-evidence/sql/${f}`, import.meta.url), 'utf8');
    // Strip -- comments first: both headers mention the predicate, so matching the raw text would
    // still pass if the real WHERE predicate were removed (review MAJOR on PR #254).
    const sql = stripSqlComments(text);
    assert.match(sql, /WHERE[^\n]*h\.VGABE IN \('1', '2'\)[^\n]*AND h\.GJAHR = '<YEAR>'/, `${f} must scope its EKBE read with h.GJAHR = '<YEAR>' in the WHERE clause`);
    assert.match(sql, /WHERE[^\n]*h\.VGABE IN \('1', '2'\)/, `${f} must keep the VGABE 1/2 history read`);
    const { open, close } = parenCounts(sql);
    assert.equal(close, open, `${f} must have balanced parentheses in its comment-stripped SQL (open ${open}, close ${close})`);
  }
});

const { selectCount, selectQuoted, selectRows } = await import('../load/sql.ts');
const fake = (rows) => ({ run: async () => rows });

test('selectRows gives lower-case keys whichever case the database uses, and refuses a row without a needed column', async () => {
  assert.deepEqual(await selectRows(fake([{ K0: 'a' }]), 'SELECT x AS k0', ['k0']), [{ k0: 'a' }]);
  assert.deepEqual(await selectRows(fake([{ k0: 'a' }]), 'SELECT x AS k0', ['k0']), [{ k0: 'a' }]);
  await assert.rejects(selectRows(fake([{ OTHER: 'a' }]), 'SELECT x AS k0', ['k0']), /without column k0/);
});

test('selectQuoted needs quoted aliases and every column in every row; selectCount needs a number', async () => {
  await assert.rejects(selectQuoted(fake([]), 'SELECT x AS company', ['company']), /not quoted/);
  await assert.rejects(selectQuoted(fake([{ COMPANY: '1' }]), 'SELECT x AS "company"', ['company']), /without column company/);
  assert.deepEqual(await selectQuoted(fake([{ company: '1' }]), 'SELECT x AS "company"', ['company']), [{ company: '1' }]);
  assert.equal(await selectCount(fake([{ N: 5 }]), 'SELECT COUNT(*) AS n'), 5);
  await assert.rejects(selectCount(fake([]), 'SELECT COUNT(*) AS n'), /no number/);
});
