// `npm run parity`: every folder here is one measure, and all must match the reference.
// A measure is checked by its folder's check.js (which loads it through RAW and CORE) or, until it
// has one, by test/<measure>.test.js. A folder with neither fails.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const measures = readdirSync(here('./'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
if (!measures.length) throw new Error('No parity cases');

for (const measure of measures) {
  const started = Date.now();
  if (existsSync(here(`./${measure}/check.js`))) {
    const { default: check } = await import(`./${measure}/check.js`);
    await check();
  } else {
    const test = here(`../test/${measure}.test.js`);
    if (!existsSync(test)) throw new Error(`Parity case ${measure} has no check`);
    const { status } = spawnSync(process.execPath, ['--test', test], { stdio: 'inherit' });
    if (status !== 0) throw new Error(`Parity case ${measure} failed`);
  }
  process.stdout.write(`${measure} parity passed in ${Date.now() - started} ms.\n`);
}
