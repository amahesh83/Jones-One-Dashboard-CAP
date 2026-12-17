import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { calculateCommitmentAgeingByCompany } from '../srv/measures/commitmentAgeing.ts';

// Synthetic-only performance and equivalence cover for the single-pass ageing calculation.
// The publication path used to re-run the whole calculation once per company (plus two full
// runs), which on the FY2025-sized load (306,751 lines, 17 companies) ran past 17 minutes with
// no output. These tests pin the documented rule (docs/measures/commitment-ageing.md A1-A4)
// with expected values computed here in plain cents arithmetic, and bound the single-pass cost
// so reintroducing per-company full recalculations trips the suite.

const BUSINESS_DATE = '2025-12-31';
const AGES = [10, 45, 75, 120, 400, 800, -5];
const money = (cents) => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;
const centsOf = (text) => Math.round(Number(text) * 100);
const dateAtAge = (age) => new Date(Date.parse(`${BUSINESS_DATE}T00:00:00.000Z`) - age * 86_400_000).toISOString().slice(0, 10);
const DATES = AGES.map(dateAtAge);

function syntheticDataset(count, companyCount) {
  const companies = Array.from({ length: companyCount }, (_, index) => `C${String(index + 1).padStart(2, '0')}`);
  const totals = new Map(companies.map((company) => [company, { lines: 0, net: 0, received: 0, invoiced: 0 }]));
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const company = companies[i % companyCount];
    const net = 10_000 + (i % 977);
    const received = i % 3 === 0 ? 5_000 : 0;
    const invoiced = i % 7 === 0 ? 1_000 : 0;
    const row = {
      company_code: company,
      document_key: String(1_000_000_000 + i),
      line_key: '00010',
      document_date: DATES[i % DATES.length],
      document_category: i % 11 === 0 ? 'SCHEDULING_AGREEMENT' : 'PO',
      item_state: 'ACTIVE',
      return_item: i % 13 === 0 ? 'Y' : 'N',
      net_document: money(net), currency_document: 'EUR',
      net_local: money(net), currency_local: 'EUR',
      consumed_document: '', consumed_local: '',
      delivery_completed: i % 3 === 0 ? 'Y' : 'N',
      final_invoice: i % 17 === 0 ? 'Y' : 'N',
      invoice_expected: 'Y',
      received_document: money(received), received_local: money(received),
      invoiced_document: money(invoiced), invoiced_local: money(invoiced),
    };
    rows.push(row);
    const total = totals.get(company);
    total.lines += 1;
    total.net += net;
    total.received += received;
    total.invoiced += invoiced;
  }
  const controls = [];
  const progressControls = [];
  for (const company of companies) {
    const total = totals.get(company);
    for (const basis of ['DOCUMENT', 'LOCAL']) {
      controls.push({ basis, company_code: company, currency: 'EUR', count: total.lines, total: money(total.net) });
      progressControls.push({ basis, company_code: company, currency: 'EUR',
        received: money(total.received), invoiced: money(total.invoiced) });
    }
  }
  return {
    rows,
    options: {
      currency_decimals: { EUR: 2 },
      company_currencies: Object.fromEntries(companies.map((company) => [company, 'EUR'])),
      controls, progress_controls: progressControls,
      settings: { metric_revision: 'committed-v1', categories: ['PO', 'SCHEDULING_AGREEMENT'], included_states: ['ACTIVE'] },
      companies: [...companies], business_date: BUSINESS_DATE, time_zone: 'Europe/London',
      ageing: { metric_revision: 'commitment-ageing-v1', bucket_upper_days: [30, 60, 90], max_lookback_days: 730, row_cap: 5000 },
    },
  };
}

// The documented rule (A1-A4) worked out independently of the measure: per-line floor at zero
// per basis (received limit for completed delivery, otherwise net; less invoiced), return items
// negated, age in whole days to the business date, 730-day window counted outside, buckets
// 0-30 / 31-60 / 61-90 / 91+, and only the sorted line list capped at 5,000.
function expectedFromRule(rows, companies) {
  const utc = (value) => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  const groups = new Map();
  const byCompany = new Map(companies.map((company) => [company, { included: 0, outside: 0, lines: [] }]));
  const allLines = [];
  let included = 0;
  let outside = 0;
  for (const row of rows) {
    if (row.item_state === 'DELETED' || row.final_invoice === 'Y' || row.invoice_expected === 'N') continue;
    const limit = (basis) => centsOf(row.delivery_completed === 'Y'
      ? row[`received_${basis}`] : row[`net_${basis}`]);
    const openFor = (basis) => Math.max(limit(basis) - centsOf(row[`invoiced_${basis}`]), 0);
    const openDocument = openFor('document');
    if (openDocument <= 0) continue;
    const age = (utc(BUSINESS_DATE) - utc(row.document_date)) / 86_400_000;
    const company = byCompany.get(row.company_code);
    if (age < 0 || age > 730) {
      outside += 1;
      company.outside += 1;
      continue;
    }
    const bucket = age <= 30 ? '0-30' : age <= 60 ? '31-60' : age <= 90 ? '61-90' : '91+';
    const sign = row.return_item === 'Y' ? -1 : 1;
    for (const [basis, amount] of [['DOCUMENT', openDocument], ['LOCAL', openFor('local')]]) {
      const key = `${basis}\0${row.company_code}\0EUR\0${row.document_category}\0${bucket}`;
      const group = groups.get(key) ?? { basis, company_code: row.company_code, currency: 'EUR',
        category: row.document_category, bucket, cents: 0, lines: 0 };
      group.cents += sign * amount;
      group.lines += 1;
      groups.set(key, group);
    }
    included += 1;
    company.included += 1;
    const line = {
      company_code: row.company_code, document_key: row.document_key, line_key: row.line_key,
      currency_document: 'EUR', currency_local: 'EUR', category: row.document_category,
      document_date: row.document_date, age_days: age, bucket,
      open_document: money(sign * openDocument), open_local: money(sign * openFor('local')),
    };
    allLines.push(line);
    company.lines.push(line);
  }
  const byLine = (a, b) => (a.company_code < b.company_code ? -1 : a.company_code > b.company_code ? 1 : 0) ||
    (a.document_key < b.document_key ? -1 : a.document_key > b.document_key ? 1 : 0) ||
    (a.line_key < b.line_key ? -1 : a.line_key > b.line_key ? 1 : 0);
  const sortedGroups = [...groups.values()]
    .sort((a, b) => [a.basis, a.company_code, a.currency, a.category, a.bucket]
      .map((value, index) => value < [b.basis, b.company_code, b.currency, b.category, b.bucket][index] ? -1
        : value > [b.basis, b.company_code, b.currency, b.category, b.bucket][index] ? 1 : 0)
      .reduce((found, value) => found || value, 0))
    .map(({ cents, ...group }) => ({ ...group, open_commitment: money(cents) }));
  return {
    included_lines: included,
    lines_outside_window: outside,
    groups: sortedGroups,
    lines: allLines.sort(byLine).slice(0, 5000),
    companies: companies.map((company_code) => {
      const company = byCompany.get(company_code);
      const lines = [...company.lines].sort(byLine);
      return { company_code, included_lines: company.included, lines_outside_window: company.outside,
        lines_truncated: lines.length > 5000, lines: lines.slice(0, 5000) };
    }),
  };
}

test('single-pass ageing matches the documented rule per company and in full', () => {
  const { rows, options } = syntheticDataset(600, 3);
  const expected = expectedFromRule(rows, options.companies);
  const result = calculateCommitmentAgeingByCompany(rows, options);
  assert.equal(result.full.included_lines, expected.included_lines);
  assert.equal(result.full.lines_outside_window, expected.lines_outside_window);
  assert.deepEqual(result.full.groups, expected.groups);
  assert.deepEqual(result.full.lines, expected.lines);
  assert.deepEqual(result.companies.map(({ company_code, included_lines, lines_outside_window, lines_truncated, lines }) =>
    ({ company_code, included_lines, lines_outside_window, lines_truncated, lines })), expected.companies);
});

test('single-pass ageing over 50,000 lines and 17 companies completes within budget', (t) => {
  const { rows, options } = syntheticDataset(50_000, 17);
  const started = performance.now();
  const result = calculateCommitmentAgeingByCompany(rows, options);
  const elapsed = performance.now() - started;
  t.diagnostic(`calculateCommitmentAgeingByCompany 50,000 lines / 17 companies: ${elapsed.toFixed(0)} ms`);
  // Locally this pass takes ~2.5 s; the old per-company recalculation pattern took ~15 s at
  // 50,000 lines with only 5 companies (~19 full passes at 17). 15 s leaves several-fold
  // headroom for a slow CI runner while a return to repeated full passes trips it.
  assert.ok(elapsed < 15_000, `ageing took ${elapsed.toFixed(0)} ms over its 15,000 ms budget`);
  assert.equal(result.companies.length, 17);
  assert.equal(result.companies.reduce((sum, company) => sum + company.included_lines, 0), result.full.included_lines);
  assert.equal(result.companies.reduce((sum, company) => sum + company.lines_outside_window, 0),
    result.full.lines_outside_window);
  assert.ok(result.full.included_lines > 0);
  assert.ok(result.full.groups.length > 0);
});
