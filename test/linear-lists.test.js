import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { addTo } from '../srv/group.ts';

// `map.set(key, [...(map.get(key) ?? []), x])` copies the list for every row: quadratic. It killed the app out of memory on the first
// jod-dev run (about 66,000 PO numbers in one list). Use addTo (srv/group.ts), or push.
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const COPY = /\.set\([^,]+,\s*\[\.\.\.\(?\s*\w+(\.\w+)*\.get\(/;

test('no list is grown by copying it for every row', () => {
  const offenders = [];
  for (const file of ['srv', 'load'].flatMap(walk).filter((f) => f.endsWith('.ts'))) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (COPY.test(line) && !line.trim().startsWith('/')) offenders.push(`${file}:${i + 1}`); });
  }
  assert.deepEqual(offenders, []);
});

test('the guard recognises the pattern, and addTo keeps order and is linear', () => {
  assert.match('byLine.set(key, [...(byLine.get(key) ?? []), row]);', COPY);
  assert.doesNotMatch('addTo(byLine, key, row);', COPY);
  const map = new Map();
  const started = Date.now();
  for (let i = 0; i < 200_000; i++) addTo(map, i % 2 ? 'odd' : 'even', i);
  assert.ok(Date.now() - started < 1000, 'linear');
  assert.deepEqual(map.get('odd').slice(0, 3), [1, 3, 5]);
  assert.equal(map.get('even').length, 100_000);
});
