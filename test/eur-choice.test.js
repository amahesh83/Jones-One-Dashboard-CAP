// UXF-03: the one Group EUR choice. No saved choice and no address choice defaults to Group EUR on EUR-capable
// routes; an explicit company choice, saved selection and currency=EUR address are preserved. Synthetic only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EUR_CHOICE_VALUES, addressWithEur, eurInAddress, readEurChoice, readEurChoiceState, savedEurChoice,
  supportsEur, writeEurChoice,
} from '../app/dashboard/eur-choice.js';
import { parseHash } from '../app/dashboard/router.js';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
    has: (key) => values.has(key),
  };
}

const blocked = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
  removeItem: () => { throw new Error('blocked'); },
};

test('with no saved choice and no address choice, Group EUR is the default', () => {
  const storage = memoryStorage();
  assert.equal(readEurChoice(storage, '#/home'), true);
  assert.equal(readEurChoice(storage, '#/report/invoiced'), true);
  assert.deepEqual(readEurChoiceState(storage, '#/home'), { chosen: true, explicit: false, source: 'default' });
  assert.equal(storage.has('jod-group-eur'), false, 'the default is not written as an explicit choice');
  assert.equal(readEurChoice(blocked, '#/home'), true, 'blocked storage still defaults to Group EUR');
  assert.equal(readEurChoice(memoryStorage({ 'jod-group-eur': 'corrupt' }), '#/home'), true);
});

test('saved Group EUR and explicit Company currency are preserved', () => {
  const eur = memoryStorage({ 'jod-group-eur': EUR_CHOICE_VALUES.eur });
  assert.equal(readEurChoice(eur, '#/home'), true);
  assert.deepEqual(readEurChoiceState(eur, '#/home'), { chosen: true, explicit: true, source: 'saved' });
  const company = memoryStorage({ 'jod-group-eur': EUR_CHOICE_VALUES.company });
  assert.equal(readEurChoice(company, '#/home'), false);
  assert.deepEqual(readEurChoiceState(company, '#/home'), { chosen: false, explicit: true, source: 'saved' });
  assert.equal(savedEurChoice(company), false);
});

test('an explicit currency=EUR address wins over a saved company choice', () => {
  const savedCompany = memoryStorage({ 'jod-group-eur': '0' });
  assert.equal(readEurChoice(savedCompany, '#/home?currency=EUR'), true);
  assert.deepEqual(readEurChoiceState(savedCompany, '#/home?currency=EUR'),
    { chosen: true, explicit: true, source: 'address' });
  assert.equal(readEurChoice(savedCompany, '#/home'), false);
  assert.equal(eurInAddress('#/home?currency=EUR'), true);
  assert.equal(eurInAddress('#/home?slice=month%3D2025-02&currency=EUR'), true);
  assert.equal(eurInAddress('#/home'), false);
});

test('writeEurChoice distinguishes explicit EUR (1) from explicit company (0); absent means default', () => {
  const storage = memoryStorage();
  writeEurChoice(storage, true);
  assert.equal(storage.getItem('jod-group-eur'), '1');
  assert.equal(readEurChoice(storage, '#/home'), true);
  writeEurChoice(storage, false);
  assert.equal(storage.getItem('jod-group-eur'), '0');
  assert.equal(readEurChoice(storage, '#/home'), false);
  writeEurChoice(storage, null);
  assert.equal(storage.has('jod-group-eur'), false);
  assert.equal(readEurChoice(storage, '#/home'), true);
  assert.doesNotThrow(() => writeEurChoice(blocked, true));
  assert.doesNotThrow(() => writeEurChoice(blocked, false));
});

test('#/home-classic stays outside Group EUR and its address never gains currency=EUR', () => {
  assert.equal(supportsEur({ name: 'home' }), true);
  assert.equal(supportsEur(parseHash('#/home-next')), true);
  assert.equal(supportsEur({ name: 'home-classic' }), false);
  assert.equal(addressWithEur('#/home-classic', false), '#/home-classic');
  assert.equal(addressWithEur('#/home-classic', true), '#/home-classic?currency=EUR');
  const main = readFileSync(new URL('../app/dashboard/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /const groupEur = chosenGroupEur && \(eurPage \|\| eurExplicit\)/);
  assert.match(main, /readEurChoiceState\(browserSessionStorage\(\), window\.location\.hash\)/);
  assert.match(main, /groupEur=\{\{ chosen: groupEur, supported: eurPage, onChange: chooseGroupEur \}\}/);
  assert.match(main, /groupEur=\{groupEur\}/);
  assert.doesNotMatch(main, /useEffect\(\(\) => \{ writeEurChoice\(browserSessionStorage\(\), groupEur\); \}/,
    'the default is never persisted as an explicit choice on mount');
});
