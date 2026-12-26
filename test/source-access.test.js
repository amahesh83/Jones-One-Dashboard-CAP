// Step 2.1: the app container reads the SAP source only through the grantor service, with the narrowest
// grants. CI cannot run HANA, so these are text checks that the pieces agree and stay narrow.
// The real proof is the owner's runbook (docs/runbooks/app-container-source-access.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const mta = read('mta.yaml');
const SRC_DIR = 'db/src/source';
const files = readdirSync(new URL(`../${SRC_DIR}/`, import.meta.url));
const grantFiles = files.filter((f) => f.endsWith('.hdbgrants'));
const virtualTables = files.filter((f) => f.endsWith('.hdbvirtualtable'));
const GRANTOR = 'jod-qas-grantor';
const REMOTE_SOURCE = 'ECC_QAS';

// The module block of mta.yaml that starts at "- name: <name>" and ends at the next module or resource.
function block(name) {
  const start = mta.search(new RegExp(`^  - name: ${name}$`, 'm'));
  assert.ok(start >= 0, `${name} is declared in mta.yaml`);
  const rest = mta.slice(start + 1);
  const next = rest.search(/^ {2}- name: /m);
  return next < 0 ? rest : rest.slice(0, next);
}

test('mta.yaml: the grantor is an existing service, created by the owner and never by the file', () => {
  const resource = block(GRANTOR);
  assert.match(resource, /type: org\.cloudfoundry\.existing-service/);
  assert.match(resource, new RegExp(`service-name: ${GRANTOR}$`, 'm'));
  assert.doesNotMatch(resource, /user-provided|credentials|password/i);
});

test('mta.yaml: only the database deployer gets the grantor, under the key the grants files use', () => {
  const deployer = block('jod-db-deployer');
  assert.match(deployer, new RegExp(`- name: ${GRANTOR}\\s+group: SERVICE_REPLACEMENTS\\s+properties:\\s+key: ${GRANTOR}\\s+service: ~\\{grantor-service-name\\}`));
  assert.match(deployer, /TARGET_CONTAINER: ~\{hdi-service-name\}/);
  assert.match(block('jod-db'), /hdi-service-name: \$\{service-name\}/);
  assert.match(block(GRANTOR), /grantor-service-name: \$\{service-name\}/);
  for (const other of ['jod-srv', 'jod-approuter']) {
    assert.doesNotMatch(block(other), new RegExp(GRANTOR), `${other} must not see the grantor`);
  }
});

test('grants files: one grantor, only the privileges the loader needs', () => {
  assert.deepEqual(grantFiles.sort(), ['pilot-schema-fallback.hdbgrants', 'qas-remote-source.hdbgrants']);
  for (const file of grantFiles) {
    const grants = JSON.parse(read(`${SRC_DIR}/${file}`));
    assert.deepEqual(Object.keys(grants), [GRANTOR], `${file} names only the mta grantor key`);
    for (const [grantee, sets] of Object.entries(grants[GRANTOR])) {
      assert.ok(['object_owner', 'application_user'].includes(grantee), `${file}: grantee ${grantee}`);
      assert.deepEqual(Object.keys(sets).filter((k) => !['global_object_privileges', 'schema_privileges'].includes(k)), [],
        `${file}: no roles, system privileges or object lists`);
    }
  }
  const text = grantFiles.map((f) => read(`${SRC_DIR}/${f}`)).join('\n');
  assert.doesNotMatch(text, /with_grant_option|with_admin_option|\*/, 'nothing is grantable onward');
  assert.doesNotMatch(text, /INSERT|UPDATE|DELETE|DROP|ALTER|CREATE ANY|EXECUTE|ALL PRIVILEGES|REMOTE EXECUTE/i, 'read only');
});

test('remote source grant: object owner only, one remote source, create virtual table only', () => {
  const grants = JSON.parse(read(`${SRC_DIR}/qas-remote-source.hdbgrants`))[GRANTOR];
  assert.deepEqual(Object.keys(grants), ['object_owner'], 'the runtime user gets no remote source privilege');
  assert.deepEqual(grants.object_owner, {
    global_object_privileges: [{ name: REMOTE_SOURCE, type: 'REMOTE SOURCE', privileges: ['CREATE VIRTUAL TABLE'] }],
  });
});

test('pilot schema fallback: SELECT on the grantor schema only, no schema name written here', () => {
  const grants = JSON.parse(read(`${SRC_DIR}/pilot-schema-fallback.hdbgrants`))[GRANTOR];
  for (const grantee of ['object_owner', 'application_user']) {
    assert.deepEqual(grants[grantee], { schema_privileges: [{ privileges: ['SELECT'] }] });
  }
  assert.doesNotMatch(read(`${SRC_DIR}/pilot-schema-fallback.hdbgrants`), /"schema"/, 'the schema comes from the service');
});

test('virtual tables: SRC_<SAP table>, one remote source, ABAP adapter names, file name equals table name', () => {
  assert.ok(virtualTables.length >= 1);
  for (const file of virtualTables) {
    const sql = read(`${SRC_DIR}/${file}`).trim();
    const name = file.replace(/\.hdbvirtualtable$/, '');
    assert.match(name, /^SRC_[A-Z0-9_]+$/, 'slashes are dropped from the SAP name');
    const match = sql.match(/^VIRTUAL TABLE "([^"]+)" AT "ECC_QAS"\."<NULL>"\."<NULL>"\."ABAPTABLES\.([A-Z0-9/_]+)"$/);
    assert.ok(match, `${file}: statement has the pilot's proven shape`);
    assert.equal(match[1], name);
    assert.equal(`SRC_${match[2].replace(/^\//, '').replace(/\//g, '_')}`, name, 'name is the SAP table, slashes dropped');
  }
});

test('virtual tables: exactly the tables the loader reads (loader list 14 Dec; add here when the loader needs more)', () => {
  const expected = ['T001', 'TCURX', 'TCURF', 'TBSL', 'T074T', 'T024', 'BKPF', 'BSEG', 'RBKP', 'RSEG', 'RBCO', 'BSIK', 'BSAK', 'BSID', 'BSAD',
    'MSEG', 'SAPPCE_TDPC20', 'SAPPCE_TDPC21', 'SAPPCE_TDPC01', 'EKBE', 'EKKO', 'EKPO', 'EKKN', 'EKET', 'EBAN', 'LFA1',
    // Read by the People build for creator names (load/creator-names.ts), not by the loader's plan.
    'V_USR_NAME',
    // Planner version 5 (intercompany and group currency). Line text has no relation of its own: it is read from BSEG.
    'CABN', 'AUSP', 'KNA1', 'SKAT', 'TCURR', 'TCURV',
    // Read by the People build for creator e-mail addresses (load/creator-names.ts).
    'USR21', 'ADR6',
    // Planner version 6 (project costs, cost element groups and names).
    'PROJ', 'PRPS', 'RPSCO', 'SETHEADER', 'SETHEADERT', 'SETNODE', 'SETLEAF', 'CSKU'].map((t) => `SRC_${t}.hdbvirtualtable`);
  assert.deepEqual([...virtualTables].sort(), expected.sort());
});

test('db/src/.hdiconfig maps the virtual table suffix; grants files need no plugin', () => {
  const config = JSON.parse(read('db/src/.hdiconfig'));
  assert.equal(config.file_suffixes.hdbvirtualtable.plugin_name, 'com.sap.hana.di.virtualtable');
  assert.equal(config.file_suffixes.hdbgrants, undefined);
});

test('no credential in the source-access files or the runbook', () => {
  const runbook = read('docs/runbooks/app-container-source-access.md');
  const all = [mta, runbook, ...files.map((f) => read(`${SRC_DIR}/${f}`))].join('\n');
  assert.doesNotMatch(all, /"password"\s*:\s*"[^"<]/i);
  assert.doesNotMatch(all, /PASSWORD\s+"(?!<)[^"]+"/);
  assert.doesNotMatch(all, /\b\d{1,3}(\.\d{1,3}){3}\b/, 'no IP address');
  assert.match(runbook, /PASSWORD "<typed by the owner>"/, 'the placeholder shows the owner types it');
  assert.match(runbook, new RegExp(GRANTOR));
});
