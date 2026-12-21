import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// scripts/bas/*: the shortcuts the owner runs in SAP Business Application Studio. They must never hold or print
// a secret, never leave the test space, and ask before anything that changes jod-dev. cf is replaced by a stub here.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'scripts', 'bas');
const hasBash = spawnSync('bash', ['-c', 'true']).status === 0;
const numbered = readdirSync(dir).filter((f) => /^\d\d-.*\.sh$/.test(f)).sort();
const read = (f) => readFileSync(join(dir, f), 'utf8');
const opts = { skip: hasBash ? false : 'bash is not available' };

// Commands that change jod-dev, or the project's files: each script that has one must call require_cf and confirm (or only read).
const CHANGING = [/\bcf deploy\b/, /\bcf run-task\b/, /\bcf restart\b/, /\bcf set-env\b/];

test('every numbered script is valid bash and has a menu line', opts, () => {
  assert.ok(numbered.length >= 20);
  for (const f of numbered) {
    execFileSync('bash', ['-n', join(dir, f)]);
    assert.match(read(f), /^# JOD-MENU: [A-Za-z ]+ \| .+$/m, f);
  }
});

test('numbers are unique', () => {
  const nums = numbered.map((f) => f.slice(0, 2));
  assert.equal(new Set(nums).size, nums.length);
});

test('no script reads or stores a credential, prints cf env whole, or can leave the test space', () => {
  for (const f of [...numbered, 'common.sh', 'menu.sh', 'make-tasks.js']) {
    const code = read(f).split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    assert.doesNotMatch(code, /cf (login|auth)[^\n]*(-p\b|--password|--client-secret)/, `${f}: login with a secret`);
    assert.doesNotMatch(code, /passcode[^\n]*=|read[^\n]*passcode/i, `${f}: reads a passcode`);
    assert.doesNotMatch(code, /\bcf (delete|delete-service|unbind-service|delete-orphaned-routes|purge-service)/, `${f}: deletes`);
    assert.doesNotMatch(code, /--delete-services|--delete-service-keys|rm -rf|git push|git reset|git checkout/, `${f}: destructive`);
    assert.doesNotMatch(code, /prd\.mtaext|\.mtaext\s*(>|>>)|sed -i[^\n]*mtaext/, `${f}: production or writes an mtaext`);
    if (f !== '25-check-config.sh' && f !== '29-debug-bundle.sh') assert.doesNotMatch(code, /\bcf env\b/, `${f}: cf env prints the database password`);
  }
  const common = read('common.sh');
  assert.match(common, /^JOD_CF_SPACE=jod-dev;\s+readonly JOD_CF_SPACE$/m);
  assert.ok(common.indexOf('readonly JOD_CF_SPACE') > common.indexOf('. "$BAS_DIR/.env"'), 'the space is set after .env is read');
  assert.doesNotMatch(read('bas.env.example'), /^\s*JOD_CF_SPACE/m);
});

test('scripts that change jod-dev check the target space and ask first', () => {
  for (const f of numbered) {
    const code = read(f);
    if (!CHANGING.some((re) => re.test(code))) continue;
    assert.match(code, /require_cf/, `${f}: no space check`);
    assert.match(code, /confirm(_or_stop)? /, `${f}: no confirmation`);
  }
});

test('the load task command matches docs/runbooks/cf-task-run.md', () => {
  const doc = readFileSync(join(root, 'docs/runbooks/cf-task-run.md'), 'utf8');
  assert.match(doc, /node --max-old-space-size=3072 load\/task\.ts --next/);
  const code = read('26-run-task.sh');
  assert.match(code, /node --max-old-space-size=3072 load\/task\.ts \$flag/);
  assert.match(code, /-m 4G -k 2G/);
});

test('make-tasks.js lists every numbered script and passes arguments only where a script asks for them', () => {
  const out = execFileSync(process.execPath, [join(dir, 'make-tasks.js'), dir], { encoding: 'utf8' });
  const json = JSON.parse(out.replace(/^\/\/[^\n]*\n/, ''));
  assert.equal(json.tasks.length, numbered.length);
  for (const t of json.tasks) assert.match(t.command, /^bash scripts\/bas\/\d\d-[\w-]+\.sh/);
  const withArgs = json.tasks.filter((t) => t.command.includes('${input:'));
  assert.deepEqual(withArgs.map((t) => t.command.match(/bas\/(\d\d)-/)[1]).sort(), numbered.filter((f) => /^# JOD-ARGS:/m.test(read(f))).map((f) => f.slice(0, 2)).sort());
  assert.equal(json.inputs.length, withArgs.length);
});

function stubCf(space) {
  const bin = mkdtempSync(join(tmpdir(), 'jod-cf-'));
  const log = join(bin, 'calls.log');
  const script = `#!/usr/bin/env bash
echo "$*" >> "${log}"
case "$1" in
  apps) echo "jod-srv started" ;;
  target) printf 'org:   o\\nspace:   ${space}\\n' ;;
  env) cat <<'EOT'
VCAP_SERVICES: {"hana":[{"credentials":{"password":"SECRET-DB-PASSWORD"}}]}
User-Provided:
CDS_CONFIG: {"jod":{"admins":["one@example.test","two@example.test"],"load":{"year":2025}}}
EOT
  ;;
esac
`;
  writeFileSync(join(bin, 'cf'), script);
  chmodSync(join(bin, 'cf'), 0o755);
  return { bin, log };
}
const runScript = (f, { space = 'jod-dev', input = '', env = {}, scriptsDir = dir } = {}) => {
  const { bin, log } = stubCf(space);
  const r = spawnSync('bash', [join(scriptsDir, f)], { input, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, HOME: bin, ...env } });
  return { ...r, calls: (() => { try { return readFileSync(log, 'utf8'); } catch { return ''; } })() };
};

test('a restart is refused in any other space, and without "yes" nothing is changed', opts, () => {
  const wrong = runScript('30-restart-app.sh', { space: 'jod-prd', input: 'yes\n' });
  assert.notEqual(wrong.status, 0);
  assert.doesNotMatch(wrong.calls, /restart/);
  const declined = runScript('30-restart-app.sh', { input: 'no\n' });
  assert.notEqual(declined.status, 0);
  assert.doesNotMatch(declined.calls, /restart/);
  const accepted = runScript('30-restart-app.sh', { input: 'yes\n' });
  assert.equal(accepted.status, 0);
  assert.match(accepted.calls, /restart jod-srv/);
});

test('the settings check shows the load settings but neither the database password nor the admin ids', opts, () => {
  const r = runScript('25-check-config.sh');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"year": 2025/);
  assert.match(r.stdout, /\[2 ids hidden\]/);
  assert.doesNotMatch(r.stdout + r.stderr, /SECRET-DB-PASSWORD|example\.test/);
});

test('the run snippet accepts only a short company code', opts, () => {
  const ok = spawnSync('bash', [join(dir, '28-print-run-snippet.sh'), 'canary', '1234'], { encoding: 'utf8' });
  assert.match(ok.stdout, /body: '\{"canary":"1234"\}'/);
  const bad = spawnSync('bash', [join(dir, '28-print-run-snippet.sh'), 'canary', "1'};alert(1)"], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
});

test('the run snippet prints rebuild requests and rejects unsafe measures', opts, () => {
  const all = spawnSync('bash', [join(dir, '28-print-run-snippet.sh'), 'rebuild'], { encoding: 'utf8' });
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /body: '\{"rebuild":true\}'/);
  const some = spawnSync('bash', [join(dir, '28-print-run-snippet.sh'), 'rebuild', 'received,paid'], { encoding: 'utf8' });
  assert.equal(some.status, 0, some.stderr);
  assert.match(some.stdout, /body: '\{"rebuild":true,"measures":"received,paid"\}'/);
  const bads = ['received","paid', 'received;paid', '$(alert(1))', 'received, paid', 'received,', ',paid', 'received,,paid', 'Received,paid'];
  for (const measures of bads) {
    const bad = spawnSync('bash', [join(dir, '28-print-run-snippet.sh'), 'rebuild', measures], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0, measures);
    assert.doesNotMatch(bad.stdout, /body:/, measures);
    assert.match(bad.stderr, /STOP/, measures);
  }
});

test('the space cannot be overridden from the environment or from .env (review R1)', opts, () => {
  const fromEnv = runScript('30-restart-app.sh', { space: 'jod-prd', input: 'yes\n', env: { JOD_CF_SPACE: 'jod-prd' } });
  assert.notEqual(fromEnv.status, 0);
  assert.doesNotMatch(fromEnv.calls, /restart/);
  // The same files in a scratch folder with a .env that tries to change the space and the app.
  const scratch = mkdtempSync(join(tmpdir(), 'jod-bas-'));
  const copy = join(scratch, 'scripts', 'bas');
  mkdirSync(copy, { recursive: true });
  cpSync(dir, copy, { recursive: true });
  writeFileSync(join(copy, '.env'), 'JOD_CF_SPACE=jod-prd\nJOD_SRV_APP=other-app\n');
  const fromFile = runScript('30-restart-app.sh', { space: 'jod-prd', input: 'yes\n', scriptsDir: copy });
  assert.notEqual(fromFile.status, 0);
  assert.doesNotMatch(fromFile.calls, /restart/);
  const rightSpace = runScript('30-restart-app.sh', { input: 'yes\n', scriptsDir: copy });
  assert.match(rightSpace.calls, /restart jod-srv\b/);
  assert.doesNotMatch(rightSpace.calls, /other-app/);
  for (const f of ['13-deploy.sh', '15-rollback.sh', '26-run-task.sh']) {
    const r = runScript(f, { space: 'jod-prd', input: 'yes\n', env: { JOD_CF_SPACE: 'jod-prd' } });
    assert.notEqual(r.status, 0, f);
    assert.doesNotMatch(r.calls, /deploy|run-task/, f);
  }
});

// --- trustworthy output: fresh per-attempt logs, exit-status fidelity, scoped current-task reads (owner handover 17 Dec).
// Synthetic only: a configurable stand-in `cf` (and `curl`) in a temp folder; no deploy or task is ever run for real.

// Real CF CLI v8 task shapes (docs/field-evidence.md): numeric task ids (sequence ids, no GUID),
// `task name:` / `task id:` lines from run-task, and log lines keyed by the non-unique task NAME.
// `cf tasks` start times are RFC1123 (`Thu, 17 Dec 2026 10:00:00 UTC`; CLI v8.7.9 tasks_command.go
// formats with time.RFC1123), never ISO: taskRow converts its ISO shorthand argument to that real
// shape (an argument already in RFC1123 is passed through unchanged).
const TASK_NEW = '3';
const TASK_OLD = '2';
const TASK_LAUNCHED = '4';
const NAME_NEW = 'load-next-20261217T100000-111';
const NAME_OLD = 'load-next-20261217T090000-999';
const taskRow = (id, name, state, start) => `${id} ${name} ${state} ${/^[A-Z][a-z]{2},/.test(start) ? start : new Date(start).toUTCString().replace(/ GMT$/, ' UTC')} node --max-old-space-size=3072 load/task.ts --next`;
const tasksTable = (...rows) => `id name state start time command\n${rows.join('\n')}\n`;
const taskLog = (ts, name, body) => `${ts} [APP/TASK/${name}/0] OUT ${body}`;

function makeStub({
  srvTasks = '', dbTasks = '', recentLog = '', apps = 'jod-srv started\njod-approuter started\n',
  route = 'example.test', deployExit = 0, deploySleep = 0, deployCrash = false, runTaskExit = 0,
  curlRoot = '302', curlIndex = '200', curlExitRoot = 0, curlExitIndex = 0, mtaOpsLines = 1,
} = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'jod-stub-'));
  const data = join(bin, 'data');
  mkdirSync(data);
  writeFileSync(join(data, 'srvTasks.txt'), srvTasks);
  writeFileSync(join(data, 'dbTasks.txt'), dbTasks);
  writeFileSync(join(data, 'recentLog.txt'), recentLog);
  writeFileSync(join(data, 'apps.txt'), apps);
  const binPosix = bin.replace(/\\/g, '/');
  const script = `#!/usr/bin/env bash
d="${binPosix}/data"
echo "$*" >> "${binPosix}/calls.log"
case "$1" in
  target) printf 'org:   o\\nspace:   jod-dev\\n' ;;
  apps) cat "$d/apps.txt" ;;
  app) if [ "$2" = "jod-approuter" ]; then printf 'name: jod-approuter\\nroutes: ${route}\\n'; else printf 'name: %s\\nstate: started\\n' "$2"; fi ;;
  tasks) case "$2" in jod-db-deployer) cat "$d/dbTasks.txt" ;; *) cat "$d/srvTasks.txt" ;; esac ;;
  logs) cat "$d/recentLog.txt" ;;
  services) echo "no services" ;;
  mta-ops) i=0; while [ "$i" -lt ${mtaOpsLines} ]; do echo "operation $i"; i=$((i + 1)); done ;;
  deploy) echo "deploy step output"; ${deployCrash ? `echo '{"jod_event":"run.crash"}'; ` : ''}${deploySleep ? `sleep ${deploySleep}; ` : ''}exit ${deployExit} ;;
  run-task) tname=""; prev=""; for a in "$@"; do if [ "$prev" = "--name" ]; then tname="$a"; fi; prev="$a"; done; [ -n "$tname" ] || tname="load-next"; echo "Creating task for app jod-srv in org o / space jod-dev as u..."; echo "OK"; echo; echo "Task has been submitted successfully for execution."; echo "task name:   $tname"; echo "task id:     ${TASK_LAUNCHED}"; exit ${runTaskExit} ;;
esac
`;
  writeFileSync(join(bin, 'cf'), script);
  writeFileSync(join(bin, 'curl'), `#!/usr/bin/env bash
for a in "$@"; do case "$a" in *index.html) printf '%s' '${curlIndex}'; exit ${curlExitIndex} ;; esac; done
printf '%s' '${curlRoot}'; exit ${curlExitRoot}
`);
  chmodSync(join(bin, 'cf'), 0o755);
  chmodSync(join(bin, 'curl'), 0o755);
  const calls = () => { try { return readFileSync(join(bin, 'calls.log'), 'utf8'); } catch { return ''; } };
  return { bin, calls };
}

function makeWaitStub({ states = ['RUNNING', 'SUCCEEDED'], tasksExit = 0 } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'jod-wait-'));
  const data = join(bin, 'data');
  mkdirSync(data);
  const binPosix = bin.replace(/\\/g, '/');
  writeFileSync(join(data, 'states.txt'), `${states.join('\n')}\n`);
  writeFileSync(join(data, 'count'), '0');
  writeFileSync(join(data, 'recentLog.txt'), `${taskLog('2026-12-17T10:05:00+0000', 'load-next-wait-1', '{"jod_event":"run.end","outcome":"success"}')}\n`);
  const script = `#!/usr/bin/env bash
d="${binPosix}/data"
echo "$*" >> "${binPosix}/calls.log"
case "$1" in
  target) printf 'org:   o\\nspace:   jod-dev\\n' ;;
  apps) echo "jod-srv started" ;;
  tasks)
    if [ "${tasksExit}" -ne 0 ]; then echo "cf tasks failed" >&2; exit ${tasksExit}; fi
    n="$(cat "$d/count" 2>/dev/null || echo 0)"; n=$((n + 1)); echo "$n" > "$d/count"
    state="$(sed -n "\${n}p" "$d/states.txt")"
    [ -n "$state" ] || state="$(tail -n 1 "$d/states.txt")"
    echo "id name state start time command"
    echo "4 load-next-wait-1 $state Thu, 17 Dec 2026 10:00:00 UTC node --max-old-space-size=3072 load/task.ts --next"
    ;;
  logs) cat "$d/recentLog.txt" ;;
esac
`;
  writeFileSync(join(bin, 'cf'), script);
  chmodSync(join(bin, 'cf'), 0o755);
  const calls = () => { try { return readFileSync(join(bin, 'calls.log'), 'utf8'); } catch { return ''; } };
  return { bin, calls };
}

const posixPath = (p) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);

function runStubbed(f, stub, { input = '', args = [], env = {}, scriptsDir = dir } = {}) {
  return spawnSync('bash', [join(scriptsDir, f), ...args], {
    input, encoding: 'utf8',
    env: { ...process.env, PATH: `${stub.bin}${delimiter}${process.env.PATH}`, HOME: stub.bin, ...env },
  });
}

function attemptLogs(stub) {
  const logDir = join(stub.bin, 'jod-logs');
  if (!existsSync(logDir)) return [];
  return readdirSync(logDir).filter((x) => x.endsWith('.log')).sort().map((x) => ({ name: x, text: readFileSync(join(logDir, x), 'utf8') }));
}

function bashCommon(body, stub) {
  return spawnSync('bash', ['-c', `. "${join(dir, 'common.sh').replace(/\\/g, '/')}"; ${body}`], {
    encoding: 'utf8', env: { ...process.env, HOME: stub.bin },
  });
}

test('outcome classification distinguishes success, partial, crash, refused, timeout and missing result', opts, () => {
  const stub = makeStub();
  const clean = join(stub.bin, 'clean.log');
  const crash = join(stub.bin, 'crash.log');
  const partial = join(stub.bin, 'partial.log');
  writeFileSync(clean, '{"jod_event":"run.end","outcome":"success"}\n');
  writeFileSync(crash, '{"jod_event":"run.crash","level":"error"}\n');
  writeFileSync(partial, '{"outcome":"partial"}\n');
  const classify = (code, file) => bashCommon(`classify_outcome ${code} "${file.replace(/\\/g, '/')}"`, stub).stdout.trim();
  assert.equal(classify(0, clean), 'SUCCESS');
  assert.equal(classify(3, partial), 'PARTIAL');
  assert.equal(classify(1, crash), 'CRASHED');
  assert.equal(classify(1, clean), 'FAILED');
  assert.equal(classify(2, clean), 'REFUSED');
  assert.equal(classify(124, clean), 'TIMEOUT');
  // A current failure is not masked by a later success marker in the same fresh log.
  assert.equal(classify(0, crash), 'CRASHED');
  assert.equal(bashCommon('classify_outcome "" ""', stub).stdout.trim(), 'MISSING-RESULT');
  const content = (file) => bashCommon(`classify_content "${file.replace(/\\/g, '/')}"`, stub).stdout.trim();
  assert.equal(content(clean), 'SUCCESS');
  assert.equal(content(partial), 'PARTIAL');
  assert.equal(content(crash), 'CRASHED');
});

test('every attempt gets a fresh log with a header, and a second attempt never reuses the first', opts, () => {
  const stub = makeStub();
  const make = bashCommon('begin_attempt deploy "cf deploy" "13-deploy.sh"; printf "%s\\n%s\\n" "$JOD_ATTEMPT_ID" "$JOD_ATTEMPT_LOG"', stub);
  assert.equal(make.status, 0, make.stderr);
  const [id1, log1] = make.stdout.trim().split('\n');
  const make2 = bashCommon('begin_attempt deploy "cf deploy" "13-deploy.sh"; printf "%s\\n%s\\n" "$JOD_ATTEMPT_ID" "$JOD_ATTEMPT_LOG"', stub);
  const [id2, log2] = make2.stdout.trim().split('\n');
  assert.notEqual(id1, id2);
  assert.notEqual(log1, log2);
  const logs = attemptLogs(stub);
  assert.equal(logs.length, 2);
  for (const { text } of logs) {
    assert.match(text, /run_id=deploy-/);
    assert.match(text, /started_utc=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
    assert.match(text, /environment=space=jod-dev/);
    assert.match(text, /git_sha=\S+/);
    assert.match(text, /deployed_version=/);
  }
  assert.doesNotMatch(logs[0].text + logs[1].text, /run\.crash/);
});

test('task status (real CF v8 shapes) reports only the current task: a stale line from an earlier same-name task does not condemn a clean current run', opts, () => {
  // Both launches share the non-unique name "load-next" (a manual `cf run-task --name load-next`):
  // numeric ids 3 (current, SUCCEEDED, started 10:00) and 2 (earlier, FAILED, started 09:00). The old
  // line's timestamp and "exit code 2" both contain digits a substring grep for "3"/"2" would match.
  const stub = makeStub({
    srvTasks: tasksTable(
      taskRow(TASK_NEW, 'load-next', 'SUCCEEDED', '2026-12-17T10:00:00Z'),
      taskRow(TASK_OLD, 'load-next', 'FAILED', '2026-12-17T09:00:00Z'),
    ),
    recentLog: `${taskLog('2026-12-17T09:05:00+0000', 'load-next', '{"level":"error","msg":"Error: stale boom"} Exit status 2')}\n${taskLog('2026-12-17T10:05:00+0000', 'load-next', '{"jod_event":"run.end","outcome":"success"}')}\n${taskLog('2026-12-17T10:06:00+0000', 'other-app', 'noise 3 2')}\n`,
  });
  const r = runStubbed('27-task-status.sh', stub);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`Current task: ${TASK_NEW} \\(name load-next\\)`));
  assert.match(r.stdout, /Result: SUCCESS/);
  assert.doesNotMatch(r.stdout, /stale boom/);
  assert.doesNotMatch(r.stdout, /Exit status 2/);
  // Explicit numeric id 2 must resolve to the EARLIER row exactly (not the latest, not a substring hit).
  const old = runStubbed('27-task-status.sh', stub, { args: [TASK_OLD] });
  assert.equal(old.status, 1, old.stdout + old.stderr);
  assert.match(old.stdout, new RegExp(`Current task: ${TASK_OLD} \\(name load-next\\)`));
  assert.match(old.stdout, /Result: CRASHED/); // its own scoped line carries "Exit status 2"
  assert.doesNotMatch(old.stdout, /run\.end/);
  // Unique-name launch (what 26 now creates) scopes by name alone.
  const unique = makeStub({
    srvTasks: tasksTable(taskRow(TASK_NEW, NAME_NEW, 'SUCCEEDED', '2026-12-17T10:00:00Z'), taskRow(TASK_OLD, NAME_OLD, 'FAILED', '2026-12-17T09:00:00Z')),
    recentLog: `${taskLog('2026-12-17T09:05:00+0000', NAME_OLD, '{"level":"error","msg":"Error: old boom"}')}\n${taskLog('2026-12-17T10:05:00+0000', NAME_NEW, '{"jod_event":"run.end","outcome":"success"}')}\n`,
  });
  const u = runStubbed('27-task-status.sh', unique, { args: [TASK_NEW] });
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.match(u.stdout, /Result: SUCCESS/);
  assert.doesNotMatch(u.stdout, /old boom/);
});

test('real RFC1123 cf tasks rows: scoping task 3 in 27/21/23 excludes the earlier same-name stale "Exit status 2", and a plain FAILED task is FAILED not CRASHED', opts, () => {
  // Literal real v8.7.9 rows: task 3 (current, FAILED, Thu 10:00 UTC) and task 2 (earlier, FAILED,
  // Thu 09:00 UTC), same non-unique name. The 09:05 line is task 2's stale crash line; task 3's own
  // 10:05 line is a plain failure with no crash marker.
  const rows = tasksTable(
    taskRow(TASK_NEW, 'load-next', 'FAILED', 'Thu, 17 Dec 2026 10:00:00 UTC'),
    taskRow(TASK_OLD, 'load-next', 'FAILED', 'Thu, 17 Dec 2026 09:00:00 UTC'),
  );
  const logLines = `${taskLog('2026-12-17T09:05:00+0000', 'load-next', '{"level":"error","msg":"Error: stale boom"} Exit status 2')}\n${taskLog('2026-12-17T10:05:00+0000', 'load-next', '{"level":"error","msg":"Error: current boom"}')}\n`;
  const stub = makeStub({ srvTasks: rows, recentLog: logLines });
  for (const args of [[], [TASK_NEW]]) {
    const r = runStubbed('27-task-status.sh', stub, { args });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /Result: FAILED/);
    assert.doesNotMatch(r.stdout, /Result: CRASHED/);
    assert.match(r.stdout, /current boom/);
    assert.doesNotMatch(r.stdout, /stale boom/);
    assert.doesNotMatch(r.stdout, /Exit status 2/);
  }
  const recent = runStubbed('21-logs-recent.sh', stub, { args: [TASK_NEW] });
  assert.equal(recent.status, 0, recent.stdout + recent.stderr);
  assert.match(recent.stdout, /current boom/);
  assert.doesNotMatch(recent.stdout, /stale boom/);
  assert.doesNotMatch(recent.stdout, /Exit status 2/);
  const logDir = join(stub.bin, 'jod-logs');
  mkdirSync(logDir, { recursive: true });
  const snapLog = join(logDir, 'task-status-rfc1123.log');
  writeFileSync(snapLog, rows + logLines);
  const found = spawnSync('bash', [join(dir, '23-find-errors.sh'), snapLog, TASK_NEW], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  assert.equal(found.status, 1, found.stdout + found.stderr);
  assert.match(found.stdout, /Outcome \(this log\/scope only\): FAILED/);
  assert.doesNotMatch(found.stdout, /CRASHED/);
  assert.match(found.stdout, /current boom/);
  assert.doesNotMatch(found.stdout, /stale boom/);
  assert.doesNotMatch(found.stdout, /Exit status 2/);
});

test('task status reports a current crash (not masked by a later success line) and a current partial', opts, () => {
  const crashStub = makeStub({
    srvTasks: tasksTable(taskRow('5', NAME_NEW, 'FAILED', '2026-12-17T11:00:00Z'), taskRow(TASK_OLD, NAME_OLD, 'SUCCEEDED', '2026-12-17T09:00:00Z')),
    recentLog: `${taskLog('2026-12-17T11:01:00+0000', NAME_NEW, '{"jod_event":"run.crash"}')}\n${taskLog('2026-12-17T11:02:00+0000', NAME_NEW, '{"jod_event":"run.end","outcome":"success"}')}\n${taskLog('2026-12-17T09:01:00+0000', NAME_OLD, 'ok')}\n`,
  });
  const crashed = runStubbed('27-task-status.sh', crashStub);
  assert.notEqual(crashed.status, 0);
  assert.match(crashed.stdout, /Result: CRASHED/);
  const partialStub = makeStub({
    srvTasks: tasksTable(taskRow(TASK_NEW, NAME_NEW, 'FAILED', '2026-12-17T10:00:00Z')),
    recentLog: `${taskLog('2026-12-17T10:01:00+0000', NAME_NEW, '{"outcome":"partial"}')}\n`,
  });
  const partial = runStubbed('27-task-status.sh', partialStub, { args: [TASK_NEW] });
  assert.equal(partial.status, 3, partial.stdout + partial.stderr);
  assert.match(partial.stdout, /Result: PARTIAL/);
  const missingStub = makeStub({ srvTasks: 'id name state start time command\n', recentLog: `${taskLog('2026-12-17T09:05:00+0000', 'load-next', '{"level":"error","msg":"Error: stale"}')}\n` });
  const missing = runStubbed('27-task-status.sh', missingStub);
  assert.equal(missing.status, 1, missing.stdout + missing.stderr);
  assert.match(missing.stdout, /MISSING-RESULT/);
  assert.doesNotMatch(missing.stdout, /stale/);
});

test('run-task refuses a conflicting active run (exit 2) before launching, and a clean launch is reported as launched with the numeric id from its own output', opts, () => {
  const busy = makeStub({ srvTasks: tasksTable(taskRow(TASK_NEW, 'load-next', 'RUNNING', '2026-12-17T10:00:00Z')) });
  const refused = runStubbed('26-run-task.sh', busy, { input: 'yes\n' });
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stdout, /Result: REFUSED/);
  assert.doesNotMatch(busy.calls(), /run-task/);
  // The pre-launch cf tasks snapshot in the attempt log holds the OLD task (id 2, generic name); the
  // launched id must come from THIS launch's `task id: 4` line, and the launch name must be unique.
  const free = makeStub({ srvTasks: tasksTable(taskRow(TASK_OLD, 'load-next', 'SUCCEEDED', '2026-12-17T09:00:00Z')) });
  const launched = runStubbed('26-run-task.sh', free, { input: 'yes\n' });
  assert.equal(launched.status, 0, launched.stdout + launched.stderr);
  assert.match(free.calls(), /run-task jod-srv/);
  assert.match(free.calls(), /--name load-next-\d{8}T\d{6}-\d+-\d+/);
  assert.match(launched.stdout, /Result: LAUNCHED/);
  assert.match(launched.stdout, new RegExp(`Task id: ${TASK_LAUNCHED}, task name: load-next-\\d{8}T\\d{6}-`));
  assert.match(launched.stdout, new RegExp(`27-task-status\\.sh ${TASK_LAUNCHED}\\b`));
  assert.doesNotMatch(launched.stdout, /did not print a task id/);
  const logs = attemptLogs(free);
  assert.ok(logs.length >= 1, 'a fresh attempt log was written');
  assert.match(logs[logs.length - 1].text, /Creating task for app jod-srv/);
  assert.match(logs[logs.length - 1].text, new RegExp(`task id:\\s+${TASK_LAUNCHED}`));
  assert.match(logs[logs.length - 1].text, /task_name=load-next-\d{8}T\d{6}-/);
  assert.match(logs[logs.length - 1].text, /run_id=run-task-/);
  // Declining the confirmation ends with the standard summary and launches nothing.
  const declinedStub = makeStub({ srvTasks: tasksTable(taskRow(TASK_OLD, 'load-next', 'SUCCEEDED', '2026-12-17T09:00:00Z')) });
  const declined = runStubbed('26-run-task.sh', declinedStub, { input: 'no\n' });
  assert.equal(declined.status, 1, declined.stdout + declined.stderr);
  assert.match(declined.stdout, /Result: REFUSED/);
  assert.match(declined.stdout, /Stopped at: confirmation/);
  assert.doesNotMatch(declinedStub.calls(), /run-task/);
});

function scratchRepo({ builtFrom } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'jod-deploy-'));
  const copy = join(scratch, 'scripts', 'bas');
  mkdirSync(copy, { recursive: true });
  cpSync(dir, copy, { recursive: true });
  mkdirSync(join(scratch, 'mta_archives'), { recursive: true });
  mkdirSync(join(scratch, 'deploy'), { recursive: true });
  writeFileSync(join(scratch, 'mta_archives', 'jod_1.0.0.mtar'), 'synthetic archive');
  writeFileSync(join(scratch, 'deploy', 'test.mtaext'), 'synthetic extension');
  const git = (...a) => execFileSync('git', a, { cwd: scratch, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.test');
  git('config', 'user.name', 'Synthetic Test');
  git('-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'synthetic');
  if (builtFrom === 'HEAD') writeFileSync(join(scratch, 'mta_archives', 'BUILT_FROM.txt'), `${git('rev-parse', '--short=12', 'HEAD').trim()} 2026-01-01T00:00:00Z\n`);
  else if (builtFrom !== undefined) writeFileSync(join(scratch, 'mta_archives', 'BUILT_FROM.txt'), builtFrom);
  return { scratch, scriptsDir: copy };
}

test('deploy without BUILT_FROM.txt fails clearly before deploying instead of printing "commit unknown"', opts, () => {
  const { scriptsDir } = scratchRepo({});
  const stub = makeStub();
  const r = runStubbed('13-deploy.sh', stub, { input: 'yes\n', scriptsDir });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /BUILT_FROM\.txt is absent/);
  assert.match(r.stdout + r.stderr, /Stopped at:/);
  assert.doesNotMatch(stub.calls(), /\bdeploy\b/);
});

test('deploy refuses a literal "unknown" (or any non-hex) BUILT_FROM.txt token instead of guessing the version', opts, () => {
  for (const bad of ['unknown 2026-01-01T00:00:00Z\n', 'not-a-commit 2026-01-01T00:00:00Z\n']) {
    const repo = scratchRepo({ builtFrom: bad });
    const stub = makeStub();
    const r = runStubbed('13-deploy.sh', stub, { input: 'yes\n', scriptsDir: repo.scriptsDir });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /Result: MISSING-RESULT/);
    assert.match(r.stdout, /not a git commit id/);
    assert.doesNotMatch(stub.calls(), /\bdeploy\b/);
  }
});

test('deploy hard-stops on a stale archive with no prompt even when "yes" is piped, and only JOD_ALLOW_STALE_ARCHIVE=yes overrides it', opts, () => {
  const repo = scratchRepo({});
  const git = (...a) => execFileSync('git', a, { cwd: repo.scratch, encoding: 'utf8' });
  const oldSha = git('rev-parse', '--short=12', 'HEAD').trim();
  git('-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'newer');
  writeFileSync(join(repo.scratch, 'mta_archives', 'BUILT_FROM.txt'), `${oldSha} 2026-01-01T00:00:00Z\n`);
  const stub = makeStub();
  const refused = runStubbed('13-deploy.sh', stub, { input: 'yes\nyes\nyes\n', scriptsDir: repo.scriptsDir });
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.match(refused.stdout, /Result: REFUSED/);
  assert.match(refused.stdout, new RegExp(`built from commit ${oldSha}, but the code is now commit`));
  assert.match(refused.stdout, /Run 12-build\.sh to rebuild/);
  assert.doesNotMatch(refused.stdout, /Type yes to go on/);
  assert.doesNotMatch(stub.calls(), /\bdeploy\b/);
  const repo2 = scratchRepo({});
  const git2 = (...a) => execFileSync('git', a, { cwd: repo2.scratch, encoding: 'utf8' });
  const oldSha2 = git2('rev-parse', '--short=12', 'HEAD').trim();
  git2('-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'newer');
  writeFileSync(join(repo2.scratch, 'mta_archives', 'BUILT_FROM.txt'), `${oldSha2} 2026-01-01T00:00:00Z\n`);
  const overrideStub = makeStub();
  const allowed = runStubbed('13-deploy.sh', overrideStub, { input: 'yes\n', env: { JOD_ALLOW_STALE_ARCHIVE: 'yes' }, scriptsDir: repo2.scriptsDir });
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);
  assert.match(allowed.stdout, /Result: SUCCESS/);
  assert.match(overrideStub.calls(), /\bdeploy\b/);
});

test('what-changed compares the archive build commit with HEAD, and stops cleanly when the record is missing or unknown', opts, () => {
  const repo = scratchRepo({ builtFrom: 'HEAD' });
  const same = spawnSync('bash', [join(repo.scriptsDir, '34-what-changed.sh')], { encoding: 'utf8' });
  assert.equal(same.status, 0, same.stdout + same.stderr);
  assert.match(same.stdout, /archive matches HEAD/);
  const git = (...a) => execFileSync('git', a, { cwd: repo.scratch, encoding: 'utf8' });
  const oldSha = git('rev-parse', '--short=12', 'HEAD').trim();
  writeFileSync(join(repo.scratch, 'README-synthetic.txt'), 'changed later\n');
  git('add', 'README-synthetic.txt');
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'add synthetic file');
  writeFileSync(join(repo.scratch, 'mta_archives', 'BUILT_FROM.txt'), `${oldSha} 2026-01-01T00:00:00Z\n`);
  const changed = spawnSync('bash', [join(repo.scriptsDir, '34-what-changed.sh')], { encoding: 'utf8' });
  assert.equal(changed.status, 0, changed.stdout + changed.stderr);
  assert.match(changed.stdout, new RegExp(`archive is from commit ${oldSha}`));
  assert.match(changed.stdout, /add synthetic file/);
  assert.match(changed.stdout, /README-synthetic\.txt/);
  const missing = scratchRepo({});
  const none = spawnSync('bash', [join(missing.scriptsDir, '34-what-changed.sh')], { encoding: 'utf8' });
  assert.equal(none.status, 0, none.stdout + none.stderr);
  assert.match(none.stdout, /BUILT_FROM\.txt is missing/);
  const unknown = scratchRepo({ builtFrom: 'unknown 2026-01-01T00:00:00Z\n' });
  const bad = spawnSync('bash', [join(unknown.scriptsDir, '34-what-changed.sh')], { encoding: 'utf8' });
  assert.equal(bad.status, 0, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /not a git commit id/);
  const ghost = scratchRepo({ builtFrom: '0123456789ab 2026-01-01T00:00:00Z\n' });
  const gone = spawnSync('bash', [join(ghost.scriptsDir, '34-what-changed.sh')], { encoding: 'utf8' });
  assert.equal(gone.status, 0, gone.stdout + gone.stderr);
  assert.match(gone.stdout, /git does not know that commit/);
});

test('wait-task polls until the task is terminal, then runs 27 and keeps its verdict; times out at the limit; and reports a failing cf tasks', opts, () => {
  // (a) RUNNING then SUCCEEDED: ends by running 27-task-status.sh and exits 0 with its SUCCESS verdict.
  const done = makeWaitStub({ states: ['RUNNING', 'SUCCEEDED'] });
  const finished = runStubbed('33-wait-task.sh', done, { args: ['4'], env: { JOD_WAIT_POLL_S: '1' } });
  assert.equal(finished.status, 0, finished.stdout + finished.stderr);
  assert.match(finished.stdout, /Task 4 RUNNING/);
  assert.match(finished.stdout, /Task 4 SUCCEEDED after/);
  assert.match(finished.stdout, /TASK 4 SUCCEEDED/);
  assert.match(finished.stdout, /Result: SUCCESS/);
  assert.match(done.calls(), /tasks jod-srv/);
  assert.doesNotMatch(done.calls(), /\b(deploy|run-task|restart)\b/);
  // (b) always RUNNING with a tiny timeout: exits 124 with a TIMEOUT summary and no deploy/run-task/restart.
  const running = makeWaitStub({ states: ['RUNNING'] });
  const timedOut = runStubbed('33-wait-task.sh', running, { args: ['4'], env: { JOD_WAIT_TIMEOUT_S: '1', JOD_WAIT_POLL_S: '1' } });
  assert.equal(timedOut.status, 124, timedOut.stdout + timedOut.stderr);
  assert.match(timedOut.stdout, /Result: TIMEOUT/);
  assert.match(timedOut.stdout, /JOD_WAIT_TIMEOUT_S=1/);
  assert.doesNotMatch(running.calls(), /\b(deploy|run-task|restart)\b/);
  // (c) cf tasks failing: exits with cf's own status and a FAILED summary.
  const broken = makeWaitStub({ states: ['RUNNING'], tasksExit: 7 });
  const failed = runStubbed('33-wait-task.sh', broken, { args: ['4'], env: { JOD_WAIT_POLL_S: '1' } });
  assert.equal(failed.status, 7, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /Result: FAILED/);
  assert.match(failed.stdout, /Run 01-cf-login\.sh/);
  assert.doesNotMatch(broken.calls(), /\b(deploy|run-task|restart)\b/);
});

test('deploy preserves the real exit status through tee, reports a timeout honestly, honours log classification on exit 0, and a clean deploy gets a fresh header log', opts, () => {
  const failing = scratchRepo({ builtFrom: 'HEAD' });
  const failStub = makeStub({ deployExit: 7 });
  const failed = runStubbed('13-deploy.sh', failStub, { input: 'yes\n', scriptsDir: failing.scriptsDir });
  assert.equal(failed.status, 7, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /Result: FAILED/);
  assert.match(failed.stdout, /exited 7/);
  assert.match(failed.stdout, /Last-good:/);
  const slow = scratchRepo({ builtFrom: 'HEAD' });
  const slowStub = makeStub({ deploySleep: 3 });
  const timed = runStubbed('13-deploy.sh', slowStub, { input: 'yes\n', env: { JOD_DEPLOY_TIMEOUT_S: '1' }, scriptsDir: slow.scriptsDir });
  assert.equal(timed.status, 124, timed.stdout + timed.stderr);
  assert.match(timed.stdout, /Result: TIMEOUT/);
  assert.match(timed.stdout, /timeout wrapper stopped cf deploy after 1s \(exit 124 is from timeout, not from cf deploy\)/);
  const cleanRepo = scratchRepo({ builtFrom: 'HEAD' });
  const cleanStub = makeStub();
  const ok = runStubbed('13-deploy.sh', cleanStub, { input: 'yes\n', scriptsDir: cleanRepo.scriptsDir });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /Result: SUCCESS/);
  const logs = attemptLogs(cleanStub);
  assert.ok(logs.length >= 1);
  assert.match(logs[0].text, /run_id=deploy-/);
  assert.match(logs[0].text, /deploy step output/);
  assert.match(logs[0].text, /deployed_version=[0-9a-f]{12}/);
  // Exit 0 with a crash marker in the deploy log: classification wins over the bare exit code.
  const crashRepo = scratchRepo({ builtFrom: 'HEAD' });
  const crashStub = makeStub({ deployCrash: true });
  const crash = runStubbed('13-deploy.sh', crashStub, { input: 'yes\n', scriptsDir: crashRepo.scriptsDir });
  assert.equal(crash.status, 0, crash.stdout + crash.stderr);
  assert.match(crash.stdout, /Result: CRASHED/);
  assert.doesNotMatch(crash.stdout, /Result: SUCCESS/);
  // Declining ends with the standard summary and deploys nothing.
  const declineRepo = scratchRepo({ builtFrom: 'HEAD' });
  const declineStub = makeStub();
  const declined = runStubbed('13-deploy.sh', declineStub, { input: 'no\n', scriptsDir: declineRepo.scriptsDir });
  assert.equal(declined.status, 1, declined.stdout + declined.stderr);
  assert.match(declined.stdout, /Result: REFUSED/);
  assert.match(declined.stdout, /Stopped at: confirmation/);
  assert.doesNotMatch(declineStub.calls(), /\bdeploy\b/);
});

test('after-deploy fails on an unhealthy app, a failed database deploy task, a stopped app, a missing bootstrap line and an unanswered route; passes (and logs route/curl) when all checks pass', opts, () => {
  const dbOk = tasksTable(taskRow('7', 'jod-db-deploy', 'SUCCEEDED', '2026-12-17T08:00:00Z'));
  const bootLog = '{"jod_event":"app.start"}\nBootstrap done\n';
  const curlEnv = (s) => ({ JOD_CURL_BIN: posixPath(join(s.bin, 'curl')) });
  const healthy = makeStub({ dbTasks: dbOk, recentLog: bootLog });
  const ok = runStubbed('14-after-deploy.sh', healthy, { env: curlEnv(healthy) });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /Result: SUCCESS/);
  assert.match(ok.stdout, /Last-good:/);
  const okLogs = attemptLogs(healthy);
  assert.ok(okLogs.length >= 1);
  assert.match(okLogs[0].text, /route lookup: jod-approuter -> example\.test/);
  assert.match(okLogs[0].text, /curl example\.test\/ -> 302 \(curl exit 0\)/);
  assert.match(okLogs[0].text, /curl example\.test\/index\.html -> 200 \(curl exit 0\)/);
  const unhealthy = makeStub({ dbTasks: dbOk, recentLog: bootLog, curlRoot: '503', curlIndex: '503' });
  const bad = runStubbed('14-after-deploy.sh', unhealthy, { env: curlEnv(unhealthy) });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /Result: FAILED/);
  assert.match(bad.stdout, /Stopped at:/);
  const dbFailed = makeStub({ dbTasks: tasksTable(taskRow('7', 'jod-db-deploy', 'FAILED', '2026-12-17T08:00:00Z')), recentLog: bootLog });
  const dbBad = runStubbed('14-after-deploy.sh', dbFailed, { env: curlEnv(dbFailed) });
  assert.equal(dbBad.status, 1, dbBad.stdout + dbBad.stderr);
  assert.match(dbBad.stdout, /Result: FAILED/);
  assert.match(dbBad.stdout, /jod-db-deployer/);
  const appDown = makeStub({ dbTasks: dbOk, recentLog: bootLog, apps: 'jod-srv stopped\njod-approuter started\n' });
  const appBad = runStubbed('14-after-deploy.sh', appDown, { env: curlEnv(appDown) });
  assert.equal(appBad.status, 1, appBad.stdout + appBad.stderr);
  assert.match(appBad.stdout, /Result: FAILED/);
  assert.match(appBad.stdout, /Stopped at: apps/);
  assert.match(appBad.stdout, /jod-srv is not shown started/);
  const noBoot = makeStub({ dbTasks: dbOk, recentLog: '{"jod_event":"something.else"}\nno start line here\n' });
  const bootBad = runStubbed('14-after-deploy.sh', noBoot, { env: curlEnv(noBoot) });
  assert.equal(bootBad.status, 1, bootBad.stdout + bootBad.stderr);
  assert.match(bootBad.stdout, /Result: FAILED/);
  assert.match(bootBad.stdout, /Stopped at: bootstrap/);
  const noAnswer = makeStub({ dbTasks: dbOk, recentLog: bootLog, curlRoot: '000', curlIndex: '000', curlExitRoot: 7, curlExitIndex: 7 });
  const routeBad = runStubbed('14-after-deploy.sh', noAnswer, { env: curlEnv(noAnswer) });
  assert.equal(routeBad.status, 1, routeBad.stdout + routeBad.stderr);
  assert.match(routeBad.stdout, /Result: FAILED/);
  assert.match(routeBad.stdout, /gave no answer \(curl exit 7, code 000\)/);
  const noAnswerLogs = attemptLogs(noAnswer);
  assert.match(noAnswerLogs[0].text, /curl example\.test\/ -> 000 \(curl exit 7\)/);
});

test('find-errors reads only the named current log/scope (real CF v8 shapes): an old error elsewhere does not condemn a clean current run', opts, () => {
  const stub = makeStub();
  const logDir = join(stub.bin, 'jod-logs');
  mkdirSync(logDir, { recursive: true });
  const runFind = (file, ...args) => spawnSync('bash', [join(dir, '23-find-errors.sh'), file, ...args], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  // A streamed log (22-logs-start.sh shape): lines keyed by task NAME, no header. Scoping by the
  // current task's unique name keeps the other task's error out.
  const streamLog = join(logDir, 'jod-srv-stream.log');
  writeFileSync(streamLog, `${taskLog('2026-12-17T10:05:00+0000', NAME_NEW, '{"jod_event":"run.end","outcome":"success"}')}\n${taskLog('2026-12-17T09:05:00+0000', NAME_OLD, '{"level":"error","msg":"Error: other task boom"}')}\n`);
  const byName = runFind(streamLog, NAME_NEW);
  assert.equal(byName.status, 0, byName.stdout + byName.stderr);
  assert.match(byName.stdout, /Outcome \(this log\/scope only\): SUCCESS/);
  assert.doesNotMatch(byName.stdout, /other task boom/);
  // A 27-style attempt log: header + cf tasks snapshot rows + same-name log lines from two launches.
  // A NUMERIC id resolves by exact row match to the name, then the start-time window drops the stale line.
  const snapshotLog = join(logDir, 'task-status-1.log');
  writeFileSync(snapshotLog, [
    'JOD-ATTEMPT header', 'run_id=task-status-20261217T100500-9-9', '--- cf tasks snapshot (this attempt) ---',
    taskRow(TASK_NEW, 'load-next', 'SUCCEEDED', '2026-12-17T10:00:00Z'),
    taskRow(TASK_OLD, 'load-next', 'FAILED', '2026-12-17T09:00:00Z'),
    taskLog('2026-12-17T09:05:00+0000', 'load-next', '{"level":"error","msg":"Error: stale same-name boom"}'),
    taskLog('2026-12-17T10:05:00+0000', 'load-next', '{"jod_event":"run.end","outcome":"success"}'),
    '',
  ].join('\n'));
  const byId = runFind(snapshotLog, TASK_NEW);
  assert.equal(byId.status, 0, byId.stdout + byId.stderr);
  assert.match(byId.stdout, /Outcome \(this log\/scope only\): SUCCESS/);
  assert.doesNotMatch(byId.stdout, /stale same-name boom/);
  const crashLog = join(logDir, 'jod-srv-crash.log');
  writeFileSync(crashLog, `${taskLog('2026-12-17T10:01:00+0000', NAME_NEW, '{"jod_event":"run.crash"}')}\n`);
  const crashed = runFind(crashLog, NAME_NEW);
  assert.equal(crashed.status, 1, crashed.stdout + crashed.stderr);
  assert.match(crashed.stdout, /CRASHED/);
  // Header run_id also present in body lines (an app run id in JSON): auto-scope still applies.
  const runIdLog = join(logDir, 'jod-srv-run.log');
  writeFileSync(runIdLog, 'run_id=run-123\n{"run_id":"run-123","jod_event":"run.end","outcome":"success"}\n{"run_id":"other","level":"error","msg":"Error: other run boom"}\n');
  const autoScoped = runFind(runIdLog);
  assert.equal(autoScoped.status, 0, autoScoped.stdout + autoScoped.stderr);
  assert.match(autoScoped.stdout, /Outcome \(this log\/scope only\): SUCCESS/);
  assert.doesNotMatch(autoScoped.stdout, /other run boom/);
});

test('find-errors on an attempt log judges its body: a header run_id that occurs only in the header never hides body errors', opts, () => {
  const stub = makeStub();
  const logDir = join(stub.bin, 'jod-logs');
  mkdirSync(logDir, { recursive: true });
  const attemptLog = join(logDir, 'after-deploy-1.log');
  writeFileSync(attemptLog, [
    'JOD-ATTEMPT header',
    'run_id=after-deploy-20261217T100000-4242-77',
    'started_utc=2026-12-17T10:00:00Z',
    'environment=space=jod-dev app=jod-srv',
    'jod-approuter started',
    '{"level":"error","msg":"Error: boom in body"}',
    // The final_summary block every completed attempt log carries: its `Run ID:` footer line holds
    // the header id too, and must not trigger header auto-scoping that filters the body away.
    'finished_utc=2026-12-17T10:05:00Z',
    'Result: FAILED',
    'Stopped at: after-deploy',
    'Why: boom in body',
    'Last-good: unchanged',
    'Next: fix and retry',
    'Run ID: after-deploy-20261217T100000-4242-77',
    `Attempt log: ${attemptLog}`,
    '',
  ].join('\n'));
  const r = spawnSync('bash', [join(dir, '23-find-errors.sh'), attemptLog], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /Error: boom in body/);
  assert.match(r.stdout, /Outcome \(this log\/scope only\): FAILED/);
  assert.doesNotMatch(r.stdout, /Outcome \(this log\/scope only\): UNKNOWN/);
});

test('find-errors on a COMPLETED attempt log (with the final_summary Run ID footer) judges its body: PARTIAL stays PARTIAL, and a SUCCESS summary still shows body problems', opts, () => {
  const stub = makeStub();
  const logDir = join(stub.bin, 'jod-logs');
  mkdirSync(logDir, { recursive: true });
  const runFind = (file) => spawnSync('bash', [join(dir, '23-find-errors.sh'), file], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  // Exactly the shape final_summary leaves behind: header, body, finished_utc + Result block with
  // `Run ID: <header id>` and `Attempt log: <path>` footer lines.
  const completed = (name, id, body, result) => {
    const file = join(logDir, name);
    writeFileSync(file, [
      'JOD-ATTEMPT header', `run_id=${id}`, 'started_utc=2026-12-17T10:00:00Z',
      'environment=space=jod-dev app=jod-srv', 'git_sha=0123456789ab', 'deployed_version=0123456789ab',
      ...body,
      'finished_utc=2026-12-17T10:05:00Z', `Result: ${result}`, 'Stopped at: deploy', 'Why: synthetic',
      'Last-good: unchanged', 'Next: synthetic', `Run ID: ${id}`, `Attempt log: ${file}`, '',
    ].join('\n'));
    return file;
  };
  const partial = runFind(completed('deploy-partial.log', 'deploy-20261217T100000-1-1', ['{"outcome":"partial"}'], 'PARTIAL'));
  assert.equal(partial.status, 3, partial.stdout + partial.stderr);
  assert.match(partial.stdout, /Outcome \(this log\/scope only\): PARTIAL/);
  assert.doesNotMatch(partial.stdout, /Outcome \(this log\/scope only\): UNKNOWN/);
  // Summary says SUCCESS but the body carries a problem: the problem is shown, not hidden by scoping.
  const successWithProblem = runFind(completed('after-success.log', 'after-deploy-20261217T100000-2-2', ['{"level":"error","msg":"Error: body problem"}', '{"jod_event":"run.end","outcome":"success"}'], 'SUCCESS'));
  assert.equal(successWithProblem.status, 1, successWithProblem.stdout + successWithProblem.stderr);
  assert.match(successWithProblem.stdout, /Error: body problem/);
  assert.match(successWithProblem.stdout, /Outcome \(this log\/scope only\): FAILED/);
  assert.doesNotMatch(successWithProblem.stdout, /Outcome \(this log\/scope only\): UNKNOWN/);
  const cleanSuccess = runFind(completed('after-clean.log', 'after-deploy-20261217T100000-3-3', ['{"jod_event":"run.end","outcome":"success"}'], 'SUCCESS'));
  assert.equal(cleanSuccess.status, 0, cleanSuccess.stdout + cleanSuccess.stderr);
  assert.match(cleanSuccess.stdout, /Outcome \(this log\/scope only\): SUCCESS/);
});

test('no BAS script pipes into a quiet grep under pipefail (SIGPIPE would silently flip the test)', opts, () => {
  // Drop shell comments, whole-line and trailing alike, so a commented example never trips the guard
  // (and a real pipeline hiding after code on the same line still does). A `#` starts a comment only
  // outside quotes and at a word boundary, so `${x#pat}`, `$#` and a `#` inside a quoted string survive.
  const stripComment = (line) => {
    let single = false;
    let double = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '\\' && !single) { i++; continue; }
      if (c === "'" && !double) single = !single;
      else if (c === '"' && !single) double = !double;
      else if (c === '#' && !single && !double && (i === 0 || /[\s;|&()]/.test(line[i - 1]))) return line.slice(0, i);
    }
    return line;
  };
  // A grep is quiet when any flag token before its first operand carries -q (alone or in a cluster
  // such as -Fq/-qF/-Eq) or is --quiet/--silent, in any order and with other flags around it
  // (`grep -F -q`, `grep --quiet -F`): grep then exits on the first match and stops reading stdin,
  // so under pipefail the producer can die with SIGPIPE (141) and flip the test. File-operand
  // greps that are not fed by a pipe (`grep -q pat file`) are not flagged.
  const argShortFlags = new Set(['A', 'B', 'C', 'D', 'e', 'f', 'm']);
  const argLongFlags = new Set(['--after-context', '--before-context', '--context', '--max-count', '--label', '--file', '--exclude', '--include', '--exclude-dir', '--include-dir']);
  const pipedQuietGrep = (raw) => {
    const code = raw.split('\n').map(stripComment).join('\n').replace(/\\\n/g, ' ');
    const re = /(?<!\|)\|&?\s*(?:env\s+)?(?:[^\s|;&()]*\/)?grep\b/g;
    while (re.exec(code) !== null) {
      const tokens = code.slice(re.lastIndex).split(/\s+/).filter(Boolean);
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (t === '--') break;
        if (t.startsWith('--')) {
          if (/^--(quiet|silent)(=|$)/.test(t)) return true;
          if (!t.includes('=') && argLongFlags.has(t)) i++;
          continue;
        }
        if (!t.startsWith('-') || t === '-') break;
        const cluster = t.slice(1);
        let takesNext = false;
        for (let j = 0; j < cluster.length; j++) {
          if (cluster[j] === 'q') return true;
          if (argShortFlags.has(cluster[j])) { takesNext = j === cluster.length - 1; break; }
        }
        if (takesNext) i++;
      }
    }
    return false;
  };
  for (const f of [...numbered, 'common.sh', 'menu.sh']) {
    assert.equal(pipedQuietGrep(read(f)), false, `${f}: producer piped into a quiet grep under pipefail`);
  }
});

test('find-errors auto-scope on a log larger than the pipe buffer (no SIGPIPE skip): header id in the body scopes and the other run error stays out (fails pre-fix); header/footer-only id never scopes (passes before and after, pinning that the footer must never scope)', opts, () => {
  const stub = makeStub();
  const logDir = join(stub.bin, 'jod-logs');
  mkdirSync(logDir, { recursive: true });
  const runFind = (file) => spawnSync('bash', [join(dir, '23-find-errors.sh'), file], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  // >130 KB of filler after the early lines: larger than the pipe buffer. This direction
  // (header id in the body) fails on the pre-fix scripts, where the old filter-then-quiet-grep
  // pipeline died with SIGPIPE (141) and auto-scope was skipped.
  const filler = Array.from({ length: 30000 }, (_, i) => `filler line ${i} padding padding padding padding`).join('\n');
  const id = 'after-deploy-20261217T100000-1-1';
  const big = join(logDir, 'big-body-id.log');
  writeFileSync(big, [
    `run_id=${id}`,
    `{"run_id":"${id}","jod_event":"run.end","outcome":"success"}`,
    '{"run_id":"other-run","level":"error","msg":"Error: other boom"}',
    filler,
    `Run ID: ${id}`,
    `Attempt log: ${big}`,
    '',
  ].join('\n'));
  assert.ok(readFileSync(big, 'utf8').length > 130 * 1024, 'synthetic log must exceed the pipe buffer');
  const scoped = runFind(big);
  assert.equal(scoped.status, 0, scoped.stdout + scoped.stderr);
  assert.match(scoped.stdout, new RegExp(`Scoped to ${id.replace(/[-]/g, '\\-')} \\(explicit file .*scoped to header run_id ${id.replace(/[-]/g, '\\-')}`));
  assert.match(scoped.stdout, /Outcome \(this log\/scope only\): SUCCESS/);
  assert.doesNotMatch(scoped.stdout, /other boom/);
  // Id only in header/footer on a large log: auto-scope must NOT trigger, so the body is judged
  // whole-file and its own error is reported (never hidden behind header+footer). This direction
  // passes on the pre-fix scripts too, by construction (there is no id in the body either way);
  // its job is to pin that the footer must never scope, guarding against an over-broad fix.
  const footerOnly = join(logDir, 'big-footer-only.log');
  writeFileSync(footerOnly, [
    `run_id=${id}`,
    '{"level":"error","msg":"Error: large body boom"}',
    filler,
    `Run ID: ${id}`,
    `Attempt log: ${footerOnly}`,
    '',
  ].join('\n'));
  const unscoped = runFind(footerOnly);
  assert.equal(unscoped.status, 1, unscoped.stdout + unscoped.stderr);
  assert.doesNotMatch(unscoped.stdout, /scoped to header run_id/);
  assert.match(unscoped.stdout, /Error: large body boom/);
  assert.match(unscoped.stdout, /Outcome \(this log\/scope only\): FAILED/);
});

test('find-errors explicit scope wins over the whole-file safety net: scope A with no outcome marker is UNKNOWN and never borrows task B error (unscoped still catches it)', opts, () => {
  const stub = makeStub();
  const logDir = join(stub.bin, 'jod-logs');
  mkdirSync(logDir, { recursive: true });
  const file = join(logDir, 'ab.log');
  writeFileSync(file, `${taskLog('2026-12-17T10:05:00+0000', 'load-next-A', 'started ok')}\n${taskLog('2026-12-17T10:06:00+0000', 'load-next-B', '{"level":"error","msg":"Error: other task boom"}')}\n`);
  const runFind = (...args) => spawnSync('bash', [join(dir, '23-find-errors.sh'), file, ...args], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  const scoped = runFind('load-next-A');
  assert.equal(scoped.status, 0, scoped.stdout + scoped.stderr);
  assert.match(scoped.stdout, /Outcome \(this log\/scope only\): UNKNOWN/);
  assert.match(scoped.stdout, /are not borrowed/);
  assert.doesNotMatch(scoped.stdout, /other task boom/);
  assert.doesNotMatch(scoped.stdout, /Outcome \(this log\/scope only\): FAILED/);
  // Unscoped, the safety net still applies: the same file's error is reported.
  const unscoped = runFind();
  assert.equal(unscoped.status, 1, unscoped.stdout + unscoped.stderr);
  assert.match(unscoped.stdout, /other task boom/);
  assert.match(unscoped.stdout, /Outcome \(this log\/scope only\): FAILED/);
});

test('status shows only the current task per app (no SIGPIPE warning), and the recent-log snapshot is labelled historical unless scoped by numeric id', opts, () => {
  const stub = makeStub({
    srvTasks: tasksTable(
      taskRow(TASK_NEW, 'load-next', 'SUCCEEDED', '2026-12-17T10:00:00Z'),
      taskRow(TASK_OLD, 'load-next', 'FAILED', '2026-12-17T09:00:00Z'),
    ),
    dbTasks: tasksTable(taskRow('7', 'jod-db-deploy', 'FAILED', '2026-12-17T08:00:00Z')),
    recentLog: `${taskLog('2026-12-17T09:05:00+0000', 'load-next', '{"level":"error","msg":"Error: stale"} Exit status 2')}\n${taskLog('2026-12-17T10:05:00+0000', 'load-next', '{"jod_event":"run.end","outcome":"success"}')}\n`,
    mtaOpsLines: 30,
  });
  const status = runStubbed('20-status.sh', stub);
  assert.equal(status.status, 0, status.stdout + status.stderr);
  assert.match(status.stdout, new RegExp(`Current \\(latest\\) jod-srv task: ${TASK_NEW} load-next SUCCEEDED`));
  assert.doesNotMatch(status.stdout, new RegExp(`^${TASK_OLD} `, 'm'));
  assert.match(status.stdout, /Current \(latest\) jod-db-deployer task: 7 jod-db-deploy FAILED/);
  assert.doesNotMatch(status.stdout, /cf mta-ops unavailable/);
  const recent = runStubbed('21-logs-recent.sh', stub);
  assert.equal(recent.status, 0, recent.stdout + recent.stderr);
  assert.match(recent.stdout, /HISTORICAL\/UNSCOPED/);
  // Numeric scope: id 3 resolves by exact row to the same-name window - the stale 09:05 line stays out.
  const scoped = runStubbed('21-logs-recent.sh', stub, { args: [TASK_NEW] });
  assert.equal(scoped.status, 0, scoped.stdout + scoped.stderr);
  assert.match(scoped.stdout, new RegExp(`Scoped to task ${TASK_NEW} \\(name load-next\\)`));
  assert.match(scoped.stdout, /run\.end/);
  assert.doesNotMatch(scoped.stdout, /stale/);
  assert.doesNotMatch(scoped.stdout, /Exit status 2/);
  const byName = runStubbed('21-logs-recent.sh', stub, { args: ['load-next'] });
  assert.equal(byName.status, 0, byName.stdout + byName.stderr);
  assert.match(byName.stdout, /Scoped to load-next/);
});
