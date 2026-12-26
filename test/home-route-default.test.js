// The default Home route renders the new Home (HomeNextPage); the old HomePage
// stays reachable at the legacy #/home-classic route. Synthetic source checks
// only: the browser specs prove the rendered routes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { supportsEur } from '../app/dashboard/eur-choice.js';
import { buildHash, parseHash } from '../app/dashboard/router.js';

const main = readFileSync(new URL('../app/dashboard/main.jsx', import.meta.url), 'utf8');

test('the default Home route renders the new Home and #/home-next stays an alias', () => {
  assert.deepEqual(parseHash('#/home'), { name: 'home' });
  assert.deepEqual(parseHash(''), { name: 'home' });
  assert.deepEqual(parseHash('#/home-next'), { name: 'home' });
  assert.equal(buildHash({ name: 'home' }), '#/home');
  assert.match(main, /import \{ HomeNextPage \} from '\.\/home-next\/index\.jsx';/);
  assert.match(main, /\{route\.name === 'home' && <HomeNextPage\b/);
});

test('the old Home stays reachable at #/home-classic without being in the menu', () => {
  assert.deepEqual(parseHash('#/home-classic'), { name: 'home-classic' });
  assert.equal(buildHash({ name: 'home-classic' }), '#/home-classic');
  assert.match(main, /import \{ HomePage \} from '\.\/home\.jsx';/);
  assert.match(main, /\{route\.name === 'home-classic' && <HomePage\b/);
  assert.doesNotMatch(main, /href="#\/home-classic"/);
  assert.doesNotMatch(main, /id: 'home-classic'/);
});

test('the default Home uses the new Home filter choices and the EUR address', () => {
  assert.equal(supportsEur({ name: 'home' }), true);
  assert.equal(supportsEur(parseHash('#/home-next')), true);
  assert.equal(supportsEur({ name: 'home-classic' }), false);
  assert.match(main, /choices=\{route\.name === 'home'\}/);
  assert.match(main, /\['report', 'home', 'needs', 'area', 'compare'\]\.includes\(route\.name\)/);
  assert.match(main, /const inlineFilterRoutes = \['home', 'home-classic', 'compare', 'report', 'area', 'needs'\];/);
  assert.match(main, /route\.name === 'home' \|\| route\.name === 'home-classic' \|\| route\.name === 'compare'/);
});
