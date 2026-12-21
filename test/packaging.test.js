import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

// What jod-srv really runs is gen/srv (mta.yaml: path gen/srv). srv/ imports ../load/*.ts, and a cds build
// alone copies only srv/, which crashed jod-dev on start (ERR_MODULE_NOT_FOUND .../load/controls.ts).
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const genSrv = join(root, 'gen', 'srv');
const run = (args) => execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? (name === 'node_modules' ? [] : files(path)) : [path];
  });
}

test('the build script packs load/ next to the cds build output', () => {
  const build = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts.build;
  assert.match(build, /cds build --production && node setup\/pack-srv\.js/);
});

test('every relative import in the packaged jod-srv resolves inside gen/srv, and run-service loads from there', () => {
  rmSync(join(genSrv, 'load'), { recursive: true, force: true }); // no stale copy may hide a missing pack step
  run([join(root, 'node_modules/@sap/cds-dk/bin/cds.js'), 'build', '--production', '--for', 'nodejs']);
  run([join(root, 'setup/pack-srv.js')]);

  const missing = [];
  for (const file of [...files(join(genSrv, 'srv')), ...files(join(genSrv, 'load'))].filter((f) => /\.(ts|js)$/.test(f))) {
    const code = readFileSync(file, 'utf8');
    for (const [, spec] of code.matchAll(/(?:from|import\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      if (!existsSync(resolve(dirname(file), spec))) missing.push(`${file.slice(genSrv.length + 1)} -> ${spec}`);
    }
  }
  assert.deepEqual(missing, []);

  // The real failure was at module load: import the packaged copy, not the source tree.
  const url = pathToFileURL(join(genSrv, 'srv', 'run-service.ts')).href;
  const out = run(['--input-type=module', '-e', `const m = await import(${JSON.stringify(url)}); console.log(typeof m.runConfig)`]);
  assert.equal(out.trim(), 'function');
});
