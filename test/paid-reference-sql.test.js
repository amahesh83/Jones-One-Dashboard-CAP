import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Regression for docs/test-evidence/sql/apply/CTL_PAID_FOUR_CLASSES.sql (issue #58, comment 7877672947):
// an original item may be emitted by clr_ev only when cash_ev does not already emit a valid event
// for the SAME original identity (BUKRS, GJAHR, BELNR, BUZEI). The guard must match identity only,
// never the output event month (PERIOD), KIND or class.
const SQL_FILE = new URL('../docs/test-evidence/sql/apply/CTL_PAID_FOUR_CLASSES.sql', import.meta.url);

// Strip `--` comments outside single-quoted string literals (same rule as test/sql-text.test.js), so a
// comment that merely describes the guard cannot satisfy the assertions.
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

// Index of the ')' matching the '(' at `open` (parens outside string literals).
function matchingParen(sql, open) {
  assert.equal(sql[open], '(');
  let depth = 0;
  let inString = false;
  for (let i = open; i < sql.length; i++) {
    const ch = sql[i];
    if (inString) {
      if (ch === "'") {
        if (sql[i + 1] === "'") i++; else inString = false;
      }
    } else if (ch === "'") {
      inString = true;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error(`unbalanced parentheses starting at ${open}`);
}

// Body of the CTE `name AS ( ... )`, comment-stripped.
function cteBody(sql, name) {
  const match = new RegExp(`\\b${name}\\s+AS\\s*\\(`, 'i').exec(sql);
  assert.ok(match, `CTE ${name} not found`);
  const open = match.index + match[0].length - 1;
  return sql.slice(open + 1, matchingParen(sql, open));
}

// All parenthesised subqueries that follow `NOT EXISTS` in `text`.
function notExistsSubqueries(text) {
  const found = [];
  for (const match of text.matchAll(/\bNOT\s+EXISTS\s*\(/gi)) {
    const open = match.index + match[0].length - 1;
    found.push(text.slice(open + 1, matchingParen(text, open)));
  }
  return found;
}

const raw = readFileSync(SQL_FILE, 'utf8');
const sql = stripSqlComments(raw);

test('clr_ev omits an original item only when cash_ev already emits a valid event for the same identity', () => {
  const clrEv = cteBody(sql, 'clr_ev');
  const whereAt = clrEv.search(/\bWHERE\b/i);
  assert.ok(whereAt >= 0, 'clr_ev must have a WHERE clause');

  const guards = notExistsSubqueries(clrEv).filter((sub) => /\bFROM\s+cash_ev\b/i.test(sub));
  assert.equal(guards.length, 1, 'clr_ev must contain exactly one NOT EXISTS guard over cash_ev');
  const guard = guards[0].replace(/\s+/g, ' ');
  const guardAt = clrEv.search(/\bNOT\s+EXISTS\s*\([^)]*\bFROM\s+cash_ev\b/i);
  assert.ok(guardAt > whereAt, 'the cash_ev guard must be a predicate in clr_ev WHERE, not a projection');

  const cashAlias = /\bFROM\s+cash_ev\s+(\w+)/i.exec(guard)?.[1];
  const clrAlias = /\bFROM\s+clr_cl\s+(\w+)/i.exec(clrEv)?.[1];
  assert.ok(cashAlias, 'the guard must select FROM cash_ev with an alias');
  assert.ok(clrAlias, 'clr_ev must select FROM clr_cl with an alias');

  // Identity: company, original fiscal year, FI document and item -- all four, all equalities.
  for (const col of ['BUKRS', 'GJAHR', 'BELNR', 'BUZEI']) {
    assert.match(
      guard,
      new RegExp(`\\b${cashAlias}\\.${col}\\s*=\\s*${clrAlias}\\.${col}\\b`, 'i'),
      `the cash_ev guard must match ${col} on the same original item`,
    );
  }

  // Valid event: dated (8 characters, not '00000000') and nonblank currency.
  assert.match(guard, new RegExp(`LENGTH\\(\\s*TRIM\\(\\s*${cashAlias}\\.EVT_DATE\\s*\\)\\s*\\)\\s*=\\s*8`, 'i'));
  assert.match(guard, new RegExp(`\\b${cashAlias}\\.EVT_DATE\\s*<>\\s*'00000000'`, 'i'));
  assert.match(guard, new RegExp(`\\b${cashAlias}\\.WAERS\\s+IS\\s+NOT\\s+NULL`, 'i'));
  assert.match(guard, new RegExp(`TRIM\\(\\s*${cashAlias}\\.WAERS\\s*\\)\\s*<>\\s*''`, 'i'));
});

test('the cash_ev guard matches identity only, not the output event month, kind or class', () => {
  const clrEv = cteBody(sql, 'clr_ev');
  const guard = notExistsSubqueries(clrEv)
    .find((sub) => /\bFROM\s+cash_ev\b/i.test(sub))
    ?.replace(/\s+/g, ' ');
  assert.ok(guard, 'clr_ev cash_ev guard not found');

  // No comparison on the output period, class or event kind, and no period substring or class literal.
  assert.doesNotMatch(guard, /\bPERIOD\b/i);
  assert.doesNotMatch(guard, /\bCLS\b/i);
  assert.doesNotMatch(guard, /\bKIND\b/i);
  assert.doesNotMatch(guard, /\bENTRY_CLASS\b/i);
  assert.doesNotMatch(guard, /\bSUBSTRING\s*\(/i);
  // EVT_DATE is used for validity only, never equated with the clearing event date or a month.
  assert.doesNotMatch(guard, /\bEVT_DATE\s*=\s*/i);
  assert.doesNotMatch(guard, /=\s*\w+\.EVT_DATE\b/i);
  assert.doesNotMatch(guard, /'(VENDOR_PAYMENT|DOWN_PAYMENT|NON_CASH_21|UNCLASSIFIED|CLEARING|ORDINARY|PAIR_ORIGINAL|PAIR_REVERSAL)'/i);
});

test('CTL_PAID derives from CTL_PAID_CLASSES so both views inherit the guard', () => {
  const plain = cteBody(sql, 'CTL_PAID');
  assert.match(plain, /\bFROM\s+(?:<REF>\.)?CTL_PAID_CLASSES\b/i, 'CTL_PAID must read CTL_PAID_CLASSES');
});
