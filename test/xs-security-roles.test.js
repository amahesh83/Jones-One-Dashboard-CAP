// What the owner sees and assigns in the BTP cockpit: role collections named JOD_*. The scope names that CAP
// checks (@requires in srv/) stay DASH_*; the role templates link the two. This guards the link, so a rename on
// either side cannot leave a role collection that grants nothing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ROLES, rolesFor } from '../srv/access.ts';

const security = JSON.parse(readFileSync(new URL('../xs-security.json', import.meta.url), 'utf8'));
const jodName = (role) => `JOD_${role[0].toUpperCase()}${role.slice(1)}`;
const scopeNames = security.scopes.map((scope) => scope.name);

test('role templates and role collections are named JOD_*, one per role in the app', () => {
  const expected = ROLES.map(jodName).sort();
  assert.deepEqual(security['role-templates'].map((t) => t.name).sort(), expected);
  assert.deepEqual(security['role-collections'].map((c) => c.name).sort(), expected);
});

test('each role collection points at the role template of the same name', () => {
  for (const collection of security['role-collections']) {
    assert.deepEqual(collection['role-template-references'], [`$XSAPPNAME.${collection.name}`], collection.name);
  }
});

test('each role template grants exactly the scopes that srv/access.ts gives that role', () => {
  for (const role of ROLES) {
    const template = security['role-templates'].find((t) => t.name === jodName(role));
    assert.ok(template, `role template ${jodName(role)}`);
    const granted = template['scope-references'].map((ref) => ref.replace('$XSAPPNAME.', '')).sort();
    assert.deepEqual(granted, [...rolesFor(role)].sort(), role);
    for (const ref of template['scope-references']) assert.ok(scopeNames.includes(ref), `${ref} is declared`);
  }
});
