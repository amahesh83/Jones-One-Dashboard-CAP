// The real server, not a stand-in: CAP shuts the database down on an uncaught error unless `shutdown_on_uncaught_errors` is
// off, which would stop the crash reason from being written (found in review of PR 155).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import test from 'node:test';
import cds from '@sap/cds';

test('an uncaught error in the running server leaves a short reason in the run and ends the process', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jod-crash-'));
  const file = join(dir, 'crash.db');
  try {
    const child = spawn(process.execPath, ['test/crash-child.js'], { env: { ...process.env, CRASH_DB: file }, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    let out = '';
    let hung = '';
    let timer;
    // SIGKILL: CAP handles SIGTERM itself, so on Linux a frozen server could ignore the default kill and hang the run.
    const limit = (ms, what) => { clearTimeout(timer); timer = setTimeout(() => { hung = what; child.kill('SIGKILL'); }, ms); };
    // Starting the server is not what is tested, and a loaded machine takes many times longer to do it. So the 20 seconds
    // for the crash itself start at READY.
    limit(60000, 'the server did not start');
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', (d) => {
      const started = out.includes('READY\n');
      out += d;
      if (!started && out.includes('READY\n')) limit(20000, 'the process did not end after the error');
    });
    // Wait for `exit`, also after a kill: Windows cannot delete the database while the child still holds it, and that
    // second error would hide the real one.
    const code = await new Promise((resolve) => { child.on('exit', resolve); });
    clearTimeout(timer);
    assert.equal(hung, '', err);
    assert.equal(code, 1, err);
    assert.match(err, /boom from the test/, 'the full error reaches stderr');
    // The one-line JSON for the log service: written first, with the run and what it was doing, memory, and no stack.
    const line = err.split('\n').find((l) => l.includes('"jod_event":"run.crash"'));
    assert.ok(line, `a run.crash line reaches stderr\n${err}`);
    const crash = JSON.parse(line);
    assert.deepEqual([crash.run_id, crash.phase, crash.table, crash.reason], ['77777777-7777-4777-8777-777777777777', 'loading', 'EKPO', 'boom from the test']);
    assert.ok(Number.isInteger(crash.rss_mb) && crash.rss_mb > 0 && crash.peak_rss_mb >= crash.rss_mb - 1);
    const db = await cds.connect.to('crashcheck', { kind: 'sqlite', credentials: { url: file } });
    const [run] = await db.run(cds.ql.SELECT.from('jod.load.Runs'));
    assert.equal(run.status, 'failed');
    assert.equal(run.problem, 'Crashed: boom from the test');
    assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.load.RunLock')), []);
    await db.disconnect();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
