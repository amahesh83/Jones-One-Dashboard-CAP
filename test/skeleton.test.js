import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the project skeleton is ready for implementation', () => {
  assert.equal(2 + 2, 4);
});

test('MTA paths match the modules emitted by the CAP production build', () => {
  const mta = readFileSync(new URL('../mta.yaml', import.meta.url), 'utf8');
  const config = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

  assert.equal(config.cds.requires['[development]'].db.kind, 'sqlite');
  assert.equal(config.cds.requires['[production]'].db, 'hana');
  assert.match(mta, /path:\s*gen\/srv/);
  assert.match(mta, /path:\s*gen\/db/);
});

test('deployment and CLI names use the JOD identity', () => {
  const mta = readFileSync(new URL('../mta.yaml', import.meta.url), 'utf8');
  const security = JSON.parse(readFileSync(new URL('../xs-security.json', import.meta.url), 'utf8'));
  const router = JSON.parse(readFileSync(new URL('../approuter/xs-app.json', import.meta.url), 'utf8'));
  const packageConfig = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const routerPackage = JSON.parse(readFileSync(new URL('../approuter/package.json', import.meta.url), 'utf8'));

  assert.match(mta, /^ID: jod$/m);
  assert.match(mta, /description: Jones One Dashboard/);
  assert.ok([...mta.matchAll(/^\s*- name: (\S+)/gm)].every(([, name]) => name.startsWith('jod-')));
  assert.equal(security.xsappname, 'jod');
  assert.equal(security.description, 'Jones One Dashboard');
  assert.equal(packageConfig.name, 'jod-cap');
  assert.equal(routerPackage.name, 'jod-approuter');
  assert.ok(router.routes.filter((route) => route.source !== '^/logout\\.html$').every((route) => route.destination === 'jod-srv'));
});

test('production CAP auth middleware initializes with the pinned XSUAA runtime', () => {
  const require = createRequire(import.meta.url);
  const cds = require('@sap/cds');
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';

  try {
    const production = cds.env.for('cds');
    assert.equal(production.requires.auth.kind, 'xsuaa');
    assert.equal(production.requires.db.kind, 'hana');
    const auth = require('@sap/cds/lib/srv/middlewares/auth')({
      kind: production.requires.auth.kind,
      credentials: {
        clientid: 'local-test',
        clientsecret: 'local-test',
        url: 'https://localhost',
        xsappname: 'jod',
      },
    });

    assert.equal(typeof auth, 'function');
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('the root path does not redirect to itself and sign-in may only return to this app', () => {
  const router = JSON.parse(readFileSync(new URL('../approuter/xs-app.json', import.meta.url), 'utf8'));
  const mta = readFileSync(new URL('../mta.yaml', import.meta.url), 'utf8');

  assert.notEqual(router.welcomeFile, '/');
  assert.match(mta, /redirect-uris:\s*- ~\{jod-approuter-api\/app-url\}\/\*\*\s*$/m);
});

test('logout uses a public static page while app and OData routes require XSUAA', () => {
  const router = JSON.parse(readFileSync(new URL('../approuter/xs-app.json', import.meta.url), 'utf8'));
  const logoutRoute = router.routes.find((route) => route.source === '^/logout\\.html$');
  const appRoutes = router.routes.filter((route) => route !== logoutRoute);

  assert.equal(router.logout.logoutPage, '/logout.html');
  assert.deepEqual(logoutRoute && { localDir: logoutRoute.localDir, authenticationType: logoutRoute.authenticationType }, {
    localDir: 'resources',
    authenticationType: 'none',
  });
  assert.equal(readFileSync(new URL('../approuter/resources/logout.html', import.meta.url), 'utf8').includes('You are signed out'), true);
  assert.ok(appRoutes.length >= 2);
  assert.ok(appRoutes.every((route) => route.authenticationType === 'xsuaa'));
});
