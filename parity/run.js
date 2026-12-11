// `npm run parity`: every folder here is one measure with a check.js; all must match the reference.
import { readdirSync } from 'node:fs';

const measures = readdirSync(new URL('./', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
if (!measures.length) throw new Error('No parity cases');

for (const measure of measures) {
  const started = Date.now();
  const { default: check } = await import(`./${measure}/check.js`);
  await check();
  process.stdout.write(`${measure} parity passed in ${Date.now() - started} ms.\n`);
}
