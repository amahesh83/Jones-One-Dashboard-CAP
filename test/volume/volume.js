// Full-volume memory check (not part of `npm test`: it takes minutes). Builds each big measure from FY2025-sized RAW rows in a child process
// whose heap is capped, and fails when a build is killed or its peak memory is over the limit.
//   npm run test:volume                      limit 3500 MB, heap cap 3072 MB (the 4 GB CF task of docs/runbooks/cf-task-run.md)
//   JOD_VOLUME_LIMIT_MB=450 JOD_VOLUME_HEAP_MB=400 npm run test:volume    the 512 MB web app (fails today: that is the finding)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const limit = Number(process.env.JOD_VOLUME_LIMIT_MB ?? 3500);
const heap = Number(process.env.JOD_VOLUME_HEAP_MB ?? 3072);
const file = process.env.JOD_VOLUME_DB ?? join(tmpdir(), 'jod-volume.sqlite');
if (!existsSync(file)) {
  console.log(`making ${file} (about a minute)`);
  const made = spawnSync(process.execPath, ['test/volume/generate.js', file], { stdio: 'inherit' });
  if (made.status !== 0) process.exit(made.status ?? 1);
}
let failed = false;
for (const which of ['invoiced', 'paid', 'ledger']) {
  const run = spawnSync(process.execPath, [`--max-old-space-size=${heap}`, 'test/volume/measure.js', file, which], { encoding: 'utf8' });
  const line = run.stdout.trim().split('\n').at(-1);
  let result;
  try { result = JSON.parse(line); } catch { result = null; }
  if (run.status !== 0 || !result) { failed = true; console.log(`${which}: KILLED (exit ${run.status}, signal ${run.signal}) ${run.stderr.split('\n').find((l) => /heap|memory/i.test(l)) ?? ''}`); continue; }
  const over = result.peak_rss_mb > limit;
  failed ||= over;
  console.log(`${which}: peak ${result.peak_rss_mb} MB (limit ${limit}) in ${result.seconds} s, ${result.ended} ${over ? 'OVER LIMIT' : 'ok'}`);
}
process.exit(failed ? 1 : 0);
