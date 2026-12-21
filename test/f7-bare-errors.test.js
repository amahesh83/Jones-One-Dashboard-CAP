// F7 bare-Error guard for the F7-owned CORE files (docs/blank-source-values.md §10 item 5, §11.2 F7):
// every `throw new Error(...)` in them must be a reviewed entry below, keyed by its exact message
// expression and a category. A new or reworded bare error fails until someone reviews it: either it
// becomes a named RunProblem (the F7 rule for a bad raw value) or it is added here with its reason.
//
// Categories:
// - programmer: an internal invariant (a state the code proves impossible, or a bug in the build)
// - control: input, source-coverage or reconciliation validation of a build's own arguments
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const FILES = ['po-ledger.ts', 'core-received.ts', 'core-paid.ts', 'core-invoiced.ts', 'core-dpc.ts', 'core-allocation.ts', 'core-timing.ts'];
const CATEGORIES = new Set(['programmer', 'control']);
const ROOT = new URL('../srv/', import.meta.url);

// [file, exact message expression (whitespace-normalised), category]
const ALLOWLIST = [
  ['po-ledger.ts', "'PO ledger needs a four-digit year'", 'control'],
  ['po-ledger.ts', "'Unknown load'", 'control'],
  ['po-ledger.ts', "'Load has no recognised source label'", 'control'],
  ['po-ledger.ts', "'PO ledger block size must be a positive whole number'", 'control'],
  ['po-ledger.ts', "'PO ledger load key is not plain'", 'control'],
  // Internal rational helper invariant: every divisor is validated nonzero before use.
  ['po-ledger.ts', "'Fraction needs a nonzero denominator'", 'programmer'],

  ['core-received.ts', "'Received categories must be a nonempty subset of F, K and L'", 'control'],
  ['core-received.ts', "'Unknown load'", 'control'],
  ['core-received.ts', "'Load has no recognised source label'", 'control'],

  ['core-paid.ts', "'Paid reversal reference is ambiguous in the load'", 'control'],
  ['core-paid.ts', "'Paid reversal target is not a payment document'", 'control'],
  ['core-paid.ts', "'Paid reversal links are contradictory'", 'control'],
  ['core-paid.ts', "'Paid reversal document does not link back to the payment'", 'control'],
  ['core-paid.ts', "'Paid reversal document is dated before its payment'", 'control'],
  ['core-paid.ts', "'Paid reversal clearing links are contradictory'", 'control'],
  ['core-paid.ts', "'Paid reversal document is linked to multiple payments'", 'control'],
  ['core-paid.ts', "'Paid payment has multiple reversal targets'", 'control'],
  ['core-paid.ts', "'Unknown load'", 'control'],
  ['core-paid.ts', "'Duplicate Paid accounting document header'", 'programmer'],
  ['core-paid.ts', "'A Paid vendor item is both open and cleared'", 'programmer'],
  ['core-paid.ts', "'Paid row with a blank currency reached valuation'", 'programmer'],

  ['core-invoiced.ts', "'Unknown load'", 'control'],
  ['core-invoiced.ts', "'Invoice document counted as both PO-based and non-PO'", 'programmer'],
  ['core-invoiced.ts', "'A vendor item is both open and cleared'", 'programmer'],
  ['core-invoiced.ts', "'Supplier classes do not reconcile to Invoiced'", 'programmer'],

  ['core-dpc.ts', '`DPC ${field} exceeds storage width`', 'control'],
  ['core-dpc.ts', "'DPC windows must be valid, the running total cannot start after the period, and both must end together'", 'control'],
  ['core-dpc.ts', "'Unknown load'", 'control'],
  ['core-dpc.ts', "'Load has no recognised source label'", 'control'],
  ['core-dpc.ts', "'DPC source coverage must give unique companies and nonnegative integer row counts'", 'control'],
  ['core-dpc.ts', "'DPC source coverage names an unknown company'", 'control'],
  ['core-dpc.ts', '`DPC source coverage does not match for ${expected.company_code}`', 'control'],
  ['core-dpc.ts', '`DPC ${field} exceeds currency precision`', 'control'],
  ['core-dpc.ts', '`DPC adjusted control missing for ${company}/${currency}/${account}`', 'programmer'],

  ['core-allocation.ts', "'Allocation source lines and controls are required'", 'control'],
  ['core-allocation.ts', "'Allocation inputs exceed the row limit'", 'control'],
  ['core-allocation.ts', "'Invalid selected allocation line'", 'control'],
  ['core-allocation.ts', "'Selected allocation line is duplicated'", 'control'],
  ['core-allocation.ts', "'Invalid canonical allocation account row'", 'control'],
  ['core-allocation.ts', "'Allocation account row has no selected PO line'", 'control'],
  ['core-allocation.ts', "'Invalid allocation source control'", 'control'],
  ['core-allocation.ts', "'Allocation controls must cover every source company'", 'control'],
  ['core-allocation.ts', "'Allocation source line or account row controls do not reconcile'", 'control'],
  ['core-allocation.ts', "'Allocation shares do not reconcile to selected lines'", 'programmer'],
  ['core-allocation.ts', "'Unknown load'", 'control'],
  ['core-allocation.ts', "'Allocation currently accepts synthetic canonical inputs only'", 'control'],
  ['core-allocation.ts', "'Allocation settings are required'", 'control'],
  ['core-allocation.ts', "'Allocation currency precision is required'", 'control'],
  ['core-allocation.ts', "'Allocation source totals do not reconcile'", 'control'],
  ['core-allocation.ts', "'Allocation output has no selected source line'", 'programmer'],
  ['core-allocation.ts', "'Allocation output exceeds the row limit'", 'control'],
  ['core-allocation.ts', "'Load has no recognised source label'", 'control'],
  ['core-allocation.ts', "'No PO lines to allocate'", 'control'],
  ['core-allocation.ts', '`Allocation: ${groups.join(\'; \')}`', 'control'],
  ['core-allocation.ts', '`Allocation: ${unusable} account lines have no G/L account or neither cost centre nor WBS element (other account assignment types are not loaded)`', 'control'],
  ['core-allocation.ts', '`Allocation: no account-row control from the source for ${company_code}`', 'control'],
  ['core-allocation.ts', '`Allocation: lines with account assignment differ from the source for: ${differ.join(\', \')}`', 'control'],
  // Zero-value split exception guard: the source line amount must be proven zero in both bases.
  ['core-allocation.ts', "'Allocation zero-value split line amount is not zero'", 'control'],

  ['core-timing.ts', '`Timing ${field} must be an ISO date or null`', 'control'],
  ['core-timing.ts', "'Unknown load'", 'control'],
  ['core-timing.ts', "'Timing publication currently accepts synthetic loads only'", 'control'],
  ['core-timing.ts', "'Timing pairs and source coverage are required'", 'control'],
  ['core-timing.ts', "'Invalid Timing source control'", 'control'],
  ['core-timing.ts', "'Timing source population exceeds the row limit'", 'control'],
  ['core-timing.ts', "'Timing pair rows exceed the declared source population or row limit'", 'control'],
  ['core-timing.ts', "'Timing source coverage must include every company in the load'", 'control'],
  ['core-timing.ts', "'Timing pair has invalid company or key'", 'control'],
  ['core-timing.ts', "'Timing pair key is duplicated'", 'control'],
  ['core-timing.ts', "'Timing source coverage does not reconcile'", 'control'],
  ['core-timing.ts', "'Timing result does not reconcile to source coverage'", 'programmer'],
  ['core-timing.ts', "'Timing needs a four-digit year'", 'control'],
  ['core-timing.ts', "'Load has no recognised source label'", 'control'],
  ['core-timing.ts', '`Timing invoice counts differ from the source for: ${differ.join(\', \')}`', 'control'],
];

/**
 * Every `throw new Error(...)` message expression in `text`, whitespace-normalised: the first
 * argument is read with a paren-depth scan that respects quotes, so a template with nested calls
 * (`${x.map((y) => y)}`) is taken whole.
 */
function bareErrors(text) {
  const marker = 'throw new Error(';
  const found = [];
  let at = text.indexOf(marker);
  while (at >= 0) {
    let index = at + marker.length;
    let depth = 1;
    let quote = null;
    for (; index < text.length && depth > 0; index += 1) {
      const ch = text[index];
      if (quote) {
        if (ch === '\\') index += 1;
        else if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
      else if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
    }
    assert.equal(depth, 0, 'unbalanced throw new Error( in the source');
    found.push(text.slice(at + marker.length, index - 1).replace(/\s+/g, ' ').trim());
    at = text.indexOf(marker, index);
  }
  return found;
}

/** The bare errors of `sources` ({file, text}) that no allowlist entry covers, as `file: message`. */
function unlisted(sources, allowlist) {
  const reviewed = new Set(allowlist.map(([file, message]) => `${file}\0${message}`));
  return sources.flatMap(({ file, text }) => bareErrors(text)
    .filter((message) => !reviewed.has(`${file}\0${message}`))
    .map((message) => `${file}: ${message}`));
}

// Helpers in source-values.ts that throw a bare Error for a bad raw value. A literal-throw scan
// cannot see them (their throw lives in another file), so an F7-owned file must never call one
// directly: it routes through problem-values.ts (dateProblem, rawCurrencyCode, ...). Imports and
// prose do not count, because only a call has `(` after the name.
const BARE_THROWING_HELPERS = ['sapDate', 'currencyCode', 'currencyPlaces'];

/** `${helper}(` for every bare-throwing helper called in `text`. */
function helperCalls(text) {
  return BARE_THROWING_HELPERS
    .filter((helper) => new RegExp(`\\b${helper}\\s*\\(`).test(text))
    .map((helper) => `${helper}(`);
}

test('every bare Error in the F7-owned files is a reviewed allowlist entry', () => {
  const sources = FILES.map((file) => ({ file, text: readFileSync(new URL(file, ROOT), 'utf8') }));
  assert.deepEqual(unlisted(sources, ALLOWLIST), []);
});

test('the allowlist is exact: no stale entry, a known category, and only F7-owned files', () => {
  const sources = new Map(FILES.map((file) => [file, readFileSync(new URL(file, ROOT), 'utf8')]));
  const found = new Set();
  for (const [file, text] of sources) for (const message of bareErrors(text)) found.add(`${file}\0${message}`);
  for (const [file, message, category] of ALLOWLIST) {
    assert.ok(FILES.includes(file), `allowlist names a file outside the F7 scope: ${file}`);
    assert.ok(CATEGORIES.has(category), `unknown category for ${file}: ${category}`);
    assert.ok(found.has(`${file}\0${message}`), `stale allowlist entry (no such throw): ${file}: ${message}`);
  }
});

test('the guard itself catches an unlisted throw, including a nested template expression', () => {
  const sources = [{ file: 'po-ledger.ts', text: [
    "if (x) throw new Error('known');",
    'if (y) throw new Error(`bad ${rows.map((row) => row.key).join(\', \')}`);',
  ].join('\n') }];
  const allowlist = [['po-ledger.ts', "'known'", 'control']];
  assert.deepEqual(unlisted(sources, allowlist), ["po-ledger.ts: `bad ${rows.map((row) => row.key).join(', ')}`"]);
});

test('no F7-owned file calls a bare-throwing source helper directly', () => {
  const found = FILES.flatMap((file) => helperCalls(readFileSync(new URL(file, ROOT), 'utf8'))
    .map((call) => `${file}: ${call}`));
  assert.deepEqual(found, []);
});

test('the helper guard itself catches a direct call, and ignores imports and prose', () => {
  assert.deepEqual(helperCalls('const day = sapDate(row.BEDAT); const code = currencyCode(row.WAERS); const places = currencyPlaces(row.WAERS, tcurx, true);'), ['sapDate(', 'currencyCode(', 'currencyPlaces(']);
  assert.deepEqual(helperCalls("import { sapDate } from './source-values.ts'; // sapDate is wrapped by dateProblem"), []);
});
