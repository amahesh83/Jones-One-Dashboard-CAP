// What a figure of the new Home may show when it was asked for in group currency EUR (decision 37).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figureView } from '../app/dashboard/home-next/model.js';

const codes = ['S001', 'S002'];
const loaded = (data) => ({ loading: false, data, error: null });
const failed = (status, code) => ({ loading: false, data: null, error: Object.assign(new Error('synthetic'), { status, code }) });

test('a EUR refusal is its own answer, not "not published", although both arrive as 424', () => {
  assert.equal(figureView(failed(424, 'EurNotAvailable'), codes, true).reason, 'EUR is available after the next load');
  assert.equal(figureView(failed(424, 'EurHeldBack'), codes, true).reason, 'EUR is held back: a check failed');
  assert.equal(figureView(failed(424, 'SourceNotPublished'), codes, true).kind, 'unpublished');
});

test('asked in EUR, only the server EUR figure is a figure: never a company currency row', () => {
  const totals = [{ company_code: 'S001', basis: 'LOCAL', currency: 'DKK', total: '1.00' }];
  assert.equal(figureView(loaded({ version: 1, totals }), codes, true).kind, 'error');
  assert.equal(figureView(loaded({ version: 1, totals, eur: { companies: [] } }), codes, true).kind, 'no-amounts');
  const eur = { state: 'ready', total: '2.00', companies: [{ company_code: 'S001' }] };
  assert.equal(figureView(loaded({ version: 1, totals, eur }), codes, true).eur, eur);
});
