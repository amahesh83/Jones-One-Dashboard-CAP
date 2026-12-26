// Wording regression for the remaining "Group EUR unavailable" cleanup.
// Group EUR is converted by the server where a report has it; a view without
// an EUR figure says so honestly and keeps its company/document currency.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

// Files this cleanup owns. Files touched by open EUR PRs are checked there.
const CLEANED = [
  'app/dashboard/contracts.js',
  'app/dashboard/company-first/model.js',
  'app/dashboard/company-first/primitives.jsx',
  'app/dashboard/home-company-first.jsx',
  'app/dashboard/settings.jsx',
  'app/dashboard/pages/invoiced-by-company/index.jsx',
  'app/dashboard/read-adapter.js',
];

const STALE = [
  /Group EUR unavailable/i,
  /Group EUR is unavailable/i,
  /Group EUR \(unavailable\)/i,
  /EUR \(unavailable\)/i,
  /no approved (?:server-side )?conversion contract/i,
  /GROUP_EUR_UNAVAILABLE/,
  /EUR group view: Coming later/i,
  /The approved exchange-rate evidence and group conversion service are still pending/i,
];

test('no cleaned file claims Group EUR is unavailable or lacks an approved conversion contract', () => {
  for (const file of CLEANED) {
    const source = read(file);
    for (const pattern of STALE) {
      assert.doesNotMatch(source, pattern, `${file} still matches ${pattern}`);
    }
  }
});

test('cleaned files keep the truthful server-converted or not-on-this-page wording', () => {
  assert.match(read('app/dashboard/contracts.js'), /GROUP_EUR_SERVER_CONVERTED/);
  assert.match(read('app/dashboard/contracts.js'), /Group EUR is converted by the server where a report has it/);
  assert.match(read('app/dashboard/company-first/model.js'), /if \(currency === 'eur'\) return 'Group EUR';/);
  for (const file of ['app/dashboard/company-first/primitives.jsx', 'app/dashboard/home-company-first.jsx']) {
    const source = read(file);
    assert.match(source, /Group EUR is not shown on this page; amounts stay in each company\\?'s own currency and are never converted or combined\./, file);
  }
  assert.match(
    read('app/dashboard/company-first/primitives.jsx'),
    /Group EUR \(not on this page\)/,
  );
  assert.match(
    read('app/dashboard/settings.jsx'),
    /Group EUR is converted by the server where a report has it\. Document and company currencies stay separate in the supported reports\./,
  );
  const page = read('app/dashboard/pages/invoiced-by-company/index.jsx');
  assert.match(page, /This page shows company and document currency only\. Group EUR is converted by the server on the reports that have it;/);
  assert.match(page, /Company and document currency only on this page; Group EUR is converted by the server where a report has it\./);
  assert.match(page, /Group EUR is converted by the server on the reports that have it; this page shows company and document\s+currency only/);
  assert.match(page, /never converted or combined in the browser/);
  assert.match(
    read('app/dashboard/read-adapter.js'),
    /a report with a Group EUR view passes currency_view on its own read/,
  );
});
