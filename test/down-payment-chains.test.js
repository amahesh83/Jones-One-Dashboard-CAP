import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateDownPaymentChains, DPC_CARD_TEXT } from '../srv/measures/downPaymentChains.ts';
import { parseCsv } from '../srv/measures/csv.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';

function csv(name) {
  const [header, ...rows] = parseCsv(readFileSync(new URL(`../parity/down-payment-chains/input/${name}`, import.meta.url), 'utf8'));
  return rows.map((row) => Object.fromEntries(header.map((key, index) => [key, row[index]])));
}

const expected = JSON.parse(readFileSync(new URL('../parity/down-payment-chains/expected.json', import.meta.url), 'utf8'));
const inputs = { chains: csv('chains.csv'), documents: csv('documents.csv'), segments: csv('segments.csv'), controls: csv('fi-controls.csv') };
const calculate = (windows = expected.windows, controlRows = inputs.controls, data = inputs) =>
  calculateDownPaymentChains(data.chains, data.documents, data.segments, windows, controlRows);
const actual = calculate();

test('DPC parity matches reference totals, chain rows and contributing keys exactly', () => {
  assert.deepEqual({ groups: actual.groups, chains: actual.chains }, { groups: expected.groups, chains: expected.chains });
  assert.equal(actual.skipped.some((item) => item.code === 'identity-1'), true);
  assert.deepEqual(actual.groups.map(({ basis, company, currency }) => [basis, company, currency]), [
    ['DOCUMENT', 'C1', 'EUR'], ['DOCUMENT', 'C1', 'USD'],
  ]);
});

test('Certified running total stays separate; identities, reversals and flags are explicit', () => {
  const healthy = actual.chains.find((chain) => chain.chain === '10');
  const noPo = actual.chains.find((chain) => chain.chain === '20');
  const reversal = actual.chains.find((chain) => chain.chain === '30');
  const broken = actual.chains.find((chain) => chain.chain === '40');
  assert.equal(healthy.certified_period, '100.00');
  assert.equal(healthy.certified_running_total, '125.00');
  assert.equal(healthy.awaiting_release, '0.00');
  assert.equal(healthy.released, '100.00');
  assert.equal(toFixedDecimal(addDecimal(parseDecimal(healthy.awaiting_release), parseDecimal(healthy.released)), 2), healthy.certified_period);
  assert.equal(noPo.flags.includes('no_purchase_order'), true);
  assert.equal(reversal.certified_period, '0.00');
  assert.equal(reversal.awaiting_release, '0.00');
  assert.deepEqual(reversal.flags, ['certificate debit line (a reversal); netted, never dropped']);
  assert.deepEqual(broken.flags, ['identity_break']);
  assert.equal(broken.certified_period, '0');
  assert.equal(broken.awaiting_release, '0');
  const eur = actual.groups.find((group) => group.currency === 'EUR');
  assert.equal(eur?.certified_period, '140.00');
  assert.equal(eur?.certified_running_total, '165.00');
  assert.notEqual(eur?.certified_period, eur?.certified_running_total);
});

test('identity Option A lists a zeroed chain segment once and keeps the pinned reconciliation', () => {
  assert.deepEqual(actual.identity_rows.map((row) => [row.row_key, row.measure, row.amount, row.period_run]), [
    ['C1/40/0000000001/0001/0001', 'awaiting_release', '40.00', true],
  ]);
  assert.deepEqual(actual.fi_adjustments, [{ company: 'C1', currency: 'EUR', account: 'awaiting_release', amount: '40.00' }]);
  // The adjustment is report data for a hand reconciliation; the published ledger - control verdict and amounts stay pinned.
  const eur = actual.groups.find((group) => group.currency === 'EUR');
  assert.deepEqual(eur.reconciliation.awaiting_release, { ledger: '40.00', control: '39.75', difference: '0.25', verdict: 'mismatch' });
});

test('a listed K segment is taken out of the FI awaiting control before the verdict', () => {
  const eur = actual.groups.find((group) => group.currency === 'EUR');
  // The report still shows the raw FI figures (pinned), and the verdict is judged on the adjusted control:
  // the zeroed chain no longer holds its 40.00 K segment, so the FI expectation drops it: 39.75 - 40.00.
  assert.deepEqual(eur.reconciliation.awaiting_release, { ledger: '40.00', control: '39.75', difference: '0.25', verdict: 'mismatch' });
  assert.deepEqual(actual.adjusted_controls.find((row) => row.account === 'awaiting_release'), {
    company: 'C1', currency: 'EUR', account: 'awaiting_release', ledger: '40.00', control: '39.75',
    adjustment: '40.00', adjusted_control: '-0.25', adjusted_difference: '40.25', verdict: 'mismatch',
  });
  assert.deepEqual(actual.adjusted_controls.find((row) => row.account === 'retention_held'), {
    company: 'C1', currency: 'EUR', account: 'retention_held', ledger: '5.00', control: '5.50',
    adjustment: '0', adjusted_control: '5.50', adjusted_difference: '-0.50', verdict: 'mismatch',
  });
});

test('a listed J segment is taken out of the FI retention control: a raw pass never hides it', () => {
  const data = { ...inputs, segments: inputs.segments.map((row) => row.DPCNR === '40'
    ? { ...row, DPCPT: 'F', SP_GL_IND: 'J', AMT_DOCCUR_NET: '5.00' } : row) };
  // The FI control holds exactly the 5.00 the zeroed chain no longer does: the raw line alone would say reconciled.
  const controls = [{ BUKRS: 'C1', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'J', SHKZG: 'H', AMT_DOCCUR_NET: '5.00' }];
  const result = calculate(expected.windows, controls, data);
  const eur = result.groups.find((group) => group.currency === 'EUR');
  assert.deepEqual(eur.reconciliation.retention_held, { ledger: '5.00', control: '5.00', difference: '0.00', verdict: 'reconciled' });
  // The raw line passes, but the group verdict is judged on the adjusted view: the published pair must say mismatch.
  assert.equal(eur.reconciliation.verdict, 'mismatch');
  assert.deepEqual(result.adjusted_controls.find((row) => row.account === 'retention_held'), {
    company: 'C1', currency: 'EUR', account: 'retention_held', ledger: '5.00', control: '5.00',
    adjustment: '5.00', adjusted_control: '0.00', adjusted_difference: '5.00', verdict: 'mismatch',
  });
});

test('a blank posting date is skipped as period unknown, never a RangeError', () => {
  const data = { ...inputs, documents: inputs.documents.map((doc) => doc.DPCNR === '10' && doc.DCPNR === '0000000001' ? { ...doc, PSTNG_DATE: '00000000' } : doc) };
  const result = calculate(expected.windows, inputs.controls, data);
  assert.equal(result.skipped.some((item) => item.reason === 'blank mandatory date'), true);
  assert.equal(result.chains.some((chain) => chain.chain === '10'), true, 'the other documents still count');
});

test('owner card explanation text is copied exactly', () => {
  assert.equal(actual.card_text, expected.card_text);
  assert.equal(DPC_CARD_TEXT, expected.card_text);
});

test('FI 39 K/J reconciliation reports exact signed differences and keeps ledger figures', () => {
  const eur = actual.groups.find((group) => group.currency === 'EUR');
  assert.deepEqual(eur.reconciliation, {
    verdict: 'mismatch',
    awaiting_release: { ledger: '40.00', control: '39.75', difference: '0.25', verdict: 'mismatch' },
    retention_held: { ledger: '5.00', control: '5.50', difference: '-0.50', verdict: 'mismatch' },
  });
  assert.equal(eur.awaiting_release, '40.00');
  assert.equal(eur.retention_held, '5.00');
  const usd = actual.groups.find((group) => group.currency === 'USD');
  assert.equal(usd.reconciliation.verdict, 'not_available');
  assert.equal(usd.reconciliation.awaiting_release.difference, null);
  assert.equal(usd.reconciliation.retention_held.control, null);
  const unavailable = calculate(expected.windows, []);
  const noControls = unavailable.groups.find((group) => group.currency === 'EUR');
  assert.equal(noControls.reconciliation.verdict, 'not_available');
  assert.equal(noControls.retention_held, '5.00');
  assert.equal(noControls.reconciliation.retention_held.ledger, '5.00');
});

test('FI controls stay separate by company within the same currency', () => {
  const data = {
    chains: [...inputs.chains, { ...inputs.chains[0], BUKRS: 'C2', DPCNR: '50', EBELN: '8000000050', WAERS: 'EUR' }],
    documents: [...inputs.documents, { BUKRS: 'C2', DPCNR: '50', DCPNR: '0000000050', DPNRB: '0001', DOC_STAT: '1', PSTNG_DATE: '2026-03-09' }],
    segments: [...inputs.segments,
      { BUKRS: 'C2', DPCNR: '50', DCPNR: '0000000050', DPNRB: '0001', DPNRS: '0001', DPCPT: '1', SHKZG: 'H', CURRENCY: 'EUR', AMT_DOCCUR_NET: '10.00' },
      { BUKRS: 'C2', DPCNR: '50', DCPNR: '0000000050', DPNRB: '0001', DPNRS: '0002', DPCPT: 'G', SHKZG: 'H', SP_GL_IND: 'K', CURRENCY: 'EUR', AMT_DOCCUR_NET: '10.00', AMT_DOCCUR_GROSS: '12.00' }],
  };
  const controls = [...inputs.controls, { BUKRS: 'C2', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '9.50' }];
  const result = calculate(expected.windows, controls, data);
  const c1 = result.groups.find((group) => group.company === 'C1' && group.currency === 'EUR');
  const c2 = result.groups.find((group) => group.company === 'C2' && group.currency === 'EUR');
  assert.equal(c1.awaiting_release, '40.00');
  assert.equal(c2.awaiting_release, '10.00');
  assert.equal(c2.reconciliation.awaiting_release.difference, '0.50');
});

test('selected-period groups omit history-only currencies but retain history within a selected group', () => {
  const noMarch = calculate({ period: { from: '2026-04-01', through: '2026-04-30' }, running_total: { from: '2026-01-01', through: '2026-04-30' } });
  assert.deepEqual(noMarch.groups, []);
  assert.deepEqual(noMarch.chains, []);
  assert.equal(actual.groups.find((group) => group.currency === 'EUR').certified_running_total, '165.00');
  assert.equal(actual.groups.find((group) => group.currency === 'EUR').certified_period, '140.00');
});

test('status 2 is skipped before parsing its invalid posting date', () => {
  const data = { ...inputs, documents: inputs.documents.map((doc) => doc.DPCNR === '20' ? { ...doc, DOC_STAT: '2', PSTNG_DATE: '00000000' } : doc) };
  const result = calculate(expected.windows, inputs.controls, data);
  assert.equal(result.chains.some((chain) => chain.chain === '20'), false);
  assert.equal(result.groups.find((group) => group.currency === 'EUR').certified_period, '100.00');
});

test('vendor scope excludes non-vendor chains', () => {
  const data = { ...inputs, chains: inputs.chains.map((chain) => chain.DPCNR === '20' ? { ...chain, KOART: 'D' } : chain) };
  const result = calculate(expected.windows, [], data);
  assert.equal(result.chains.some((chain) => chain.chain === '20'), false);
});

test('G/K and F/J indicators remain required for Awaiting release and Retention held', () => {
  const gData = { ...inputs, segments: inputs.segments.map((row) => row.DPCNR === '20' && row.DPCPT === 'G' ? { ...row, SP_GL_IND: '' } : row) };
  const noGk = calculate(expected.windows, [], gData).chains.find((chain) => chain.chain === '20');
  assert.equal(noGk.awaiting_release, '0');
  assert.equal(noGk.flags.includes('identity_break'), true);
  const fData = { ...inputs, segments: inputs.segments.map((row) => row.DPCNR === '10' && row.DPCPT === 'F' ? { ...row, SP_GL_IND: '' } : row) };
  const noFj = calculate(expected.windows, [], fData).chains.find((chain) => chain.chain === '10');
  assert.equal(noFj.retention_held, '0');
  assert.equal(noFj.flags.includes('identity_break'), true);
});

test('D is Paid only on PA documents and excludes 0100 housekeeping', () => {
  const addDLine = (data, number, kind, objectKey) => ({
    documents: [...data.documents, { BUKRS: 'C1', DPCNR: '10', DCPNR: number, DPNRB: '0001', DPCDT: kind, DOC_STAT: '1', PSTNG_DATE: '2026-03-08', OBJ_KEY: objectKey }],
    segments: [...data.segments, { BUKRS: 'C1', DPCNR: '10', DCPNR: number, DPNRB: '0001', DPNRS: '0001', DPCPT: 'D', SHKZG: 'S', SP_GL_IND: '', CURRENCY: 'EUR', AMT_DOCCUR_NET: '20.00' }],
  });
  for (const [number, kind, objectKey] of [['0000000005', 'IN', '5100000005'], ['0000000006', 'PA', '0100000006']]) {
    const added = addDLine(inputs, number, kind, objectKey);
    const result = calculate(expected.windows, [], { ...inputs, ...added }).chains.find((chain) => chain.chain === '10');
    assert.equal(result.paid, '95.00');
  }
});

test('Still to pay remains payable less paid and reversals count on their own posting date', () => {
  const data = { ...inputs, segments: inputs.segments.map((row) => row.DPCNR === '10' && row.DPCPT === 'D' ? { ...row, AMT_DOCCUR_NET: '40.00' } : row) };
  const partiallyPaid = calculate(expected.windows, [], data).chains.find((chain) => chain.chain === '10');
  assert.equal(partiallyPaid.still_to_pay, '55.00');
  const reversalData = { ...inputs, documents: inputs.documents.map((doc) => doc.DPCNR === '30' && doc.DOC_STAT === '4' ? { ...doc, PSTNG_DATE: '2026-04-01' } : doc) };
  const march = calculate(expected.windows, [], reversalData).chains.find((chain) => chain.chain === '30');
  assert.equal(march.certified_period, '30.00');
  const april = calculate({ period: { from: '2026-04-01', through: '2026-04-30' }, running_total: { from: '2026-01-01', through: '2026-04-30' } }, [], reversalData).chains.find((chain) => chain.chain === '30');
  assert.equal(april.certified_period, '-30.00');
});

test('a later duplicate status-2 document cannot suppress the first valid chain document', () => {
  const valid = inputs.documents.find((doc) => doc.DPCNR === '20');
  const data = {
    ...inputs,
    documents: [...inputs.documents, { ...valid, DOC_STAT: '2', PSTNG_DATE: '00000000' }],
    segments: inputs.segments.map((row) => row.DPCNR === '20' ? { ...row, AMT_DOCCUR_NET: '25.00' } : row),
  };
  const result = calculate(expected.windows, [], data);
  const chain = result.chains.find((item) => item.chain === '20');
  assert.equal(chain.certified_period, '25.00');
  assert.equal(chain.awaiting_release, '25.00');
});

test('a March status-5 posting retains its group and January Certified running total', () => {
  const data = {
    chains: [{ BUKRS: 'C3', DPCNR: '60', KOART: 'K', DPCTP: 'SUBC', EBELN: '8000000060', EBELP: '00060', LIFNR: '0000000060', WAERS: 'EUR' }],
    documents: [
      { BUKRS: 'C3', DPCNR: '60', DCPNR: 'JAN', DPNRB: '0001', DOC_STAT: '1', PSTNG_DATE: '2026-01-15' },
      { BUKRS: 'C3', DPCNR: '60', DCPNR: 'MAR', DPNRB: '0001', DOC_STAT: '5', PSTNG_DATE: '2026-03-15' },
    ],
    segments: [
      { BUKRS: 'C3', DPCNR: '60', DCPNR: 'JAN', DPNRB: '0001', DPNRS: '0001', DPCPT: '1', SHKZG: 'H', CURRENCY: 'EUR', AMT_DOCCUR_NET: '25.00' },
      { BUKRS: 'C3', DPCNR: '60', DCPNR: 'JAN', DPNRB: '0001', DPNRS: '0002', DPCPT: 'G', SHKZG: 'H', SP_GL_IND: 'K', CURRENCY: 'EUR', AMT_DOCCUR_NET: '25.00', AMT_DOCCUR_GROSS: '30.00' },
      { BUKRS: 'C3', DPCNR: '60', DCPNR: 'MAR', DPNRB: '0001', DPNRS: '0001', DPCPT: 'X', SHKZG: 'H', CURRENCY: 'EUR', AMT_DOCCUR_NET: '1.00' },
    ],
  };
  const windows = { period: { from: '2026-03-01', through: '2026-03-31' }, running_total: { from: '2026-01-01', through: '2026-03-31' } };
  const result = calculate(windows, [], data);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].certified_period, '0');
  assert.equal(result.groups[0].certified_running_total, '25.00');
  assert.equal(result.chains[0].certified_period, '0');
  assert.equal(result.chains[0].certified_running_total, '25.00');
});
