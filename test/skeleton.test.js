import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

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
  assert.equal(router.routes.find((route) => route.source === '^/odata/(.*)$')?.destination, 'jod-srv');
  assert.equal(router.routes.find((route) => route.source === '^/(.*)$')?.localDir, 'resources');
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

test('the app router serves its static welcome page without a redirect loop', () => {
  const router = JSON.parse(readFileSync(new URL('../approuter/xs-app.json', import.meta.url), 'utf8'));
  const mta = readFileSync(new URL('../mta.yaml', import.meta.url), 'utf8');

  assert.equal(router.welcomeFile, '/index.html');
  assert.doesNotMatch(router.welcomeFile, /^\/$/);
  assert.match(mta, /redirect-uris:\s*- ~\{jod-approuter-api\/app-url\}\/\*\*\s*$/m);
  assert.ok(router.routes.findIndex((route) => route.source === '^/odata/(.*)$')
    < router.routes.findIndex((route) => route.source === '^/(.*)$'));
});

test('logout is public while OData and ordinary static routes keep XSUAA protection', () => {
  const router = JSON.parse(readFileSync(new URL('../approuter/xs-app.json', import.meta.url), 'utf8'));
  const logoutRoute = router.routes.find((route) => route.source === '^/logout\\.html$');
  const odataRoute = router.routes.find((route) => route.source === '^/odata/(.*)$');
  const staticRoute = router.routes.find((route) => route.source === '^/(.*)$');

  assert.equal(router.logout.logoutPage, '/logout.html');
  assert.deepEqual(logoutRoute && { localDir: logoutRoute.localDir, authenticationType: logoutRoute.authenticationType }, {
    localDir: 'resources',
    authenticationType: 'none',
  });
  const signedOut = readFileSync(new URL('../approuter/resources/logout.html', import.meta.url), 'utf8');
  assert.equal(signedOut.includes('You are signed out'), true);
  // AUD-46: a way back, and no promise that it asks for a password.
  // AUD-68: an address the browser holds no old copy of; "/" redirects to the welcome file, which it may still hold.
  assert.match(signedOut, /<a href="\/index\.html\?signin">Sign in again<\/a>/);
  // AUD-68: a copy of a file may be kept, but the browser asks before using it. No file name here changes with a build.
  assert.deepEqual([logoutRoute.cacheControl, staticRoute.cacheControl], ['no-cache', 'no-cache']);
  assert.match(signedOut, /without being asked for a password/);
  assert.deepEqual(odataRoute && {
    destination: odataRoute.destination,
    authenticationType: odataRoute.authenticationType,
    csrfProtection: odataRoute.csrfProtection,
  }, { destination: 'jod-srv', authenticationType: 'xsuaa', csrfProtection: true });
  assert.deepEqual(staticRoute && { localDir: staticRoute.localDir, authenticationType: staticRoute.authenticationType }, {
    localDir: 'resources',
    authenticationType: 'xsuaa',
  });
  assert.ok(router.routes.filter((route) => route !== logoutRoute).every((route) => route.authenticationType === 'xsuaa'));
});
