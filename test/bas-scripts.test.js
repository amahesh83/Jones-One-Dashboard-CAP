import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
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
  const r = spawnSync('bash', [join(scriptsDir, f)], { input, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: bin, ...env } });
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
