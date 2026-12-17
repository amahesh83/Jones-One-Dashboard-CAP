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
    assert.match(code, /confirm /, `${f}: no confirmation`);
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

const TASK_NEW = 'aaaaaaaa-1111-2222-3333-444444444444';
const TASK_OLD = 'bbbbbbbb-1111-2222-3333-444444444444';
const TASK_LAUNCHED = 'cccccccc-1111-2222-3333-444444444444';

function makeStub({
  srvTasks = '', dbTasks = '', recentLog = '', apps = 'jod-srv started\njod-approuter started\n',
  route = 'example.test', deployExit = 0, deploySleep = 0, runTaskExit = 0, curlRoot = '302', curlIndex = '200',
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
  mta-ops) echo "no operations" ;;
  deploy) echo "deploy step output"; ${deploySleep ? `sleep ${deploySleep}; ` : ''}exit ${deployExit} ;;
  run-task) echo "Creating task load-next in app jod-srv"; echo "task guid: ${TASK_LAUNCHED}"; exit ${runTaskExit} ;;
esac
`;
  writeFileSync(join(bin, 'cf'), script);
  writeFileSync(join(bin, 'curl'), `#!/usr/bin/env bash
for a in "$@"; do case "$a" in *index.html) printf '%s' '${curlIndex}'; exit 0 ;; esac; done
printf '%s' '${curlRoot}'
`);
  chmodSync(join(bin, 'cf'), 0o755);
  chmodSync(join(bin, 'curl'), 0o755);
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

test('task status reports only the current task: a stale FAILED line from an earlier task does not condemn a clean current run', opts, () => {
  const stub = makeStub({
    srvTasks: `id name state\n${TASK_NEW} load-next SUCCEEDED\n${TASK_OLD} load-next FAILED\n`,
    recentLog: `APP/TASK/${TASK_OLD}/0 FAILED with exit code 2 = refused (lock held)\nAPP/TASK/${TASK_NEW}/0 {"jod_event":"run.end","outcome":"success"}\n`,
  });
  const r = runStubbed('27-task-status.sh', stub);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`Current task: ${TASK_NEW}`));
  assert.match(r.stdout, /Result: SUCCESS/);
  assert.doesNotMatch(r.stdout, new RegExp(`Current task: ${TASK_OLD}`));
  assert.doesNotMatch(r.stdout, /FAILED with exit code 2 = refused/);
});

test('task status reports a current crash (not masked by a later success line) and a current partial', opts, () => {
  const crashStub = makeStub({
    srvTasks: `id name state\n${TASK_NEW} load-next FAILED\n${TASK_OLD} load-next SUCCEEDED\n`,
    recentLog: `APP/TASK/${TASK_NEW}/0 {"jod_event":"run.crash"}\nAPP/TASK/${TASK_NEW}/0 {"jod_event":"run.end","outcome":"success"}\nAPP/TASK/${TASK_OLD}/0 ok\n`,
  });
  const crashed = runStubbed('27-task-status.sh', crashStub);
  assert.notEqual(crashed.status, 0);
  assert.match(crashed.stdout, /Result: CRASHED/);
  const partialStub = makeStub({
    srvTasks: `id name state\n${TASK_NEW} load-next FAILED\n`,
    recentLog: `APP/TASK/${TASK_NEW}/0 {"outcome":"partial"}\n`,
  });
  const partial = runStubbed('27-task-status.sh', partialStub, { args: [TASK_NEW] });
  assert.notEqual(partial.status, 0);
  assert.match(partial.stdout, /Result: PARTIAL/);
  const missingStub = makeStub({ srvTasks: 'id name state\n', recentLog: `APP/TASK/${TASK_OLD}/0 FAILED with exit code 2\n` });
  const missing = runStubbed('27-task-status.sh', missingStub);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stdout, /MISSING-RESULT/);
  assert.doesNotMatch(missing.stdout, /FAILED with exit code 2 = refused/);
});

test('run-task refuses a conflicting active run before launching, and a clean launch is reported as launched (not success)', opts, () => {
  const busy = makeStub({ srvTasks: `id name state\n${TASK_NEW} load-next RUNNING\n` });
  const refused = runStubbed('26-run-task.sh', busy, { input: 'yes\n' });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout, /Result: REFUSED/);
  assert.doesNotMatch(busy.calls(), /run-task/);
  const free = makeStub({ srvTasks: `id name state\n${TASK_OLD} load-next SUCCEEDED\n` });
  const launched = runStubbed('26-run-task.sh', free, { input: 'yes\n' });
  assert.equal(launched.status, 0, launched.stderr);
  assert.match(free.calls(), /run-task jod-srv/);
  assert.match(launched.stdout, /Result: LAUNCHED/);
  assert.match(launched.stdout, new RegExp(TASK_LAUNCHED));
  assert.match(launched.stdout, /27-task-status\.sh cccccccc-/);
  const logs = attemptLogs(free);
  assert.ok(logs.length >= 1, 'a fresh attempt log was written');
  assert.match(logs[logs.length - 1].text, /Creating task load-next/);
  assert.match(logs[logs.length - 1].text, /run_id=run-task-/);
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
  if (builtFrom !== undefined) writeFileSync(join(scratch, 'mta_archives', 'BUILT_FROM.txt'), builtFrom);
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

test('deploy preserves the real exit status through tee, reports a timeout, and a clean deploy gets a fresh header log', opts, () => {
  const failing = scratchRepo({ builtFrom: 'unknown 2026-01-01T00:00:00Z\n' });
  const failStub = makeStub({ deployExit: 7 });
  const failed = runStubbed('13-deploy.sh', failStub, { input: 'yes\n', scriptsDir: failing.scriptsDir });
  assert.equal(failed.status, 7, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /Result: FAILED/);
  assert.match(failed.stdout, /exited 7/);
  assert.match(failed.stdout, /Last-good:/);
  const slow = scratchRepo({ builtFrom: 'unknown 2026-01-01T00:00:00Z\n' });
  const slowStub = makeStub({ deploySleep: 3 });
  const timed = runStubbed('13-deploy.sh', slowStub, { input: 'yes\n', env: { JOD_DEPLOY_TIMEOUT_S: '1' }, scriptsDir: slow.scriptsDir });
  assert.equal(timed.status, 124, timed.stdout + timed.stderr);
  assert.match(timed.stdout, /Result: TIMEOUT/);
  const cleanRepo = scratchRepo({ builtFrom: 'unknown 2026-01-01T00:00:00Z\n' });
  const cleanStub = makeStub();
  const ok = runStubbed('13-deploy.sh', cleanStub, { input: 'yes\n', scriptsDir: cleanRepo.scriptsDir });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /Result: SUCCESS/);
  const logs = attemptLogs(cleanStub);
  assert.ok(logs.length >= 1);
  assert.match(logs[0].text, /run_id=deploy-/);
  assert.match(logs[0].text, /deploy step output/);
  assert.match(logs[0].text, /deployed_version=unknown/);
});

test('after-deploy fails on an unhealthy app and on a failed database deploy task, and passes when all checks pass', opts, () => {
  const healthy = makeStub({
    dbTasks: `id name state\ndddddddd-1 db SUCCEEDED\n`,
    recentLog: '{"jod_event":"app.start"}\nBootstrap done\n',
  });
  const curlEnv = (s) => ({ JOD_CURL_BIN: posixPath(join(s.bin, 'curl')) });
  const ok = runStubbed('14-after-deploy.sh', healthy, { env: curlEnv(healthy) });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /Result: SUCCESS/);
  assert.match(ok.stdout, /Last-good:/);
  const unhealthy = makeStub({
    dbTasks: `id name state\ndddddddd-1 db SUCCEEDED\n`,
    recentLog: '{"jod_event":"app.start"}\nBootstrap done\n',
    curlRoot: '503', curlIndex: '503',
  });
  const bad = runStubbed('14-after-deploy.sh', unhealthy, { env: curlEnv(unhealthy) });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout, /Result: FAILED/);
  assert.match(bad.stdout, /Stopped at:/);
  const dbFailed = makeStub({
    dbTasks: `id name state\ndddddddd-1 db FAILED\n`,
    recentLog: '{"jod_event":"app.start"}\nBootstrap done\n',
  });
  const dbBad = runStubbed('14-after-deploy.sh', dbFailed, { env: curlEnv(dbFailed) });
  assert.notEqual(dbBad.status, 0);
  assert.match(dbBad.stdout, /Result: FAILED/);
  assert.match(dbBad.stdout, /jod-db-deployer/);
});

test('find-errors reads only the named current log/scope: an old error in a prior log does not condemn a clean current run', opts, () => {
  const stub = makeStub();
  const logDir = join(stub.bin, 'jod-logs');
  mkdirSync(logDir, { recursive: true });
  const oldLog = join(logDir, 'jod-srv-old.log');
  const newLog = join(logDir, 'jod-srv-new.log');
  writeFileSync(oldLog, 'run_id=old-run\n{"level":"error","msg":"Error: old boom"}\n');
  writeFileSync(newLog, `run_id=${TASK_NEW}\nAPP/TASK/${TASK_NEW}/0 {"jod_event":"run.end","outcome":"success"}\nAPP/TASK/${TASK_OLD}/0 {"level":"error","msg":"Error: other task boom"}\n`);
  const clean = spawnSync('bash', [join(dir, '23-find-errors.sh'), newLog], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /Outcome \(this log\/scope only\): SUCCESS/);
  assert.doesNotMatch(clean.stdout, /other task boom/);
  const scoped = spawnSync('bash', [join(dir, '23-find-errors.sh'), newLog, TASK_NEW], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  assert.equal(scoped.status, 0, scoped.stdout + scoped.stderr);
  assert.match(scoped.stdout, /Outcome \(this log\/scope only\): SUCCESS/);
  assert.doesNotMatch(scoped.stdout, /other task boom/);
  const crashLog = join(logDir, 'jod-srv-crash.log');
  writeFileSync(crashLog, `APP/TASK/${TASK_NEW}/0 {"jod_event":"run.crash"}\n`);
  const crashed = spawnSync('bash', [join(dir, '23-find-errors.sh'), crashLog, TASK_NEW], { encoding: 'utf8', env: { ...process.env, HOME: stub.bin } });
  assert.notEqual(crashed.status, 0);
  assert.match(crashed.stdout, /CRASHED/);
});

test('status shows only the current task per app, and the recent-log snapshot is labelled historical unless scoped by id', opts, () => {
  const stub = makeStub({
    srvTasks: `id name state\n${TASK_NEW} load-next SUCCEEDED\n${TASK_OLD} load-next FAILED\n`,
    dbTasks: `id name state\ndddddddd-1 db FAILED\n`,
    recentLog: `APP/TASK/${TASK_OLD}/0 FAILED with exit code 2 = refused\nAPP/TASK/${TASK_NEW}/0 hello\n`,
  });
  const status = runStubbed('20-status.sh', stub);
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, new RegExp(`Current \\(latest\\) jod-srv task: ${TASK_NEW}`));
  assert.doesNotMatch(status.stdout, new RegExp(`^${TASK_OLD} `, 'm'));
  assert.match(status.stdout, /Current \(latest\) jod-db-deployer task: dddddddd-1 .*FAILED/);
  const recent = runStubbed('21-logs-recent.sh', stub);
  assert.equal(recent.status, 0, recent.stderr);
  assert.match(recent.stdout, /HISTORICAL\/UNSCOPED/);
  const scoped = runStubbed('21-logs-recent.sh', stub, { args: [TASK_NEW] });
  assert.equal(scoped.status, 0, scoped.stderr);
  assert.match(scoped.stdout, new RegExp(`Scoped to ${TASK_NEW}`));
  assert.doesNotMatch(scoped.stdout, /FAILED with exit code 2 = refused/);
});
