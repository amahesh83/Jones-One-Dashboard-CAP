// The hash router is pure: these cases pin every route shape in
// docs/screens/ui-revamp-v2.md 3.3 and the build/parse round trips.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHash, hashForArea, hashForPage, hashForUpcoming, parseHash } from '../app/dashboard/router.js';

test('empty hashes are home without needing a rewrite', () => {
  for (const hash of ['', '#', '#/']) {
    assert.deepEqual(parseHash(hash), { name: 'home' }, JSON.stringify(hash));
  }
});

test('the skip link target is not a not-found route', () => {
  assert.deepEqual(parseHash('#main-content'), { name: 'skip' });
});

test('#/home-next is an alias of the default Home; #/home-classic keeps the old Home route', () => {
  assert.deepEqual(parseHash('#/home-next'), { name: 'home' });
  assert.deepEqual(parseHash('#/home-next?currency=EUR'), { name: 'home' });
  assert.deepEqual(parseHash('#/home-classic'), { name: 'home-classic' });
  assert.equal(buildHash({ name: 'home-next' }), '#/home-next');
  assert.equal(buildHash({ name: 'home-classic' }), '#/home-classic');
  assert.deepEqual(parseHash(buildHash({ name: 'home-classic' })), { name: 'home-classic' });
  assert.equal(parseHash('#/home-next/extra').name, 'notFound');
  assert.equal(parseHash('#/home-classic/extra').name, 'notFound');
});

test('top-level routes parse and build round-trip', () => {
  const cases = [
    [{ name: 'home' }, '#/home'],
    [{ name: 'home-classic' }, '#/home-classic'],
    [{ name: 'needs' }, '#/needs'],
    [{ name: 'reports' }, '#/reports'],
    [{ name: 'compare' }, '#/compare'],
    [{ name: 'favourites' }, '#/favourites'],
    [{ name: 'downloads' }, '#/downloads'],
    [{ name: 'information' }, '#/information'],
    [{ name: 'settings', section: null }, '#/settings'],
    [{ name: 'settings', section: 'appearance' }, '#/settings/appearance'],
    [{ name: 'settings', section: 'access' }, '#/settings/access'],
    [{ name: 'settings', section: 'companies' }, '#/settings/companies'],
    [{ name: 'settings', section: 'notifications' }, '#/settings/notifications'],
  ];
  for (const [route, hash] of cases) {
    assert.equal(buildHash(route), hash);
    assert.deepEqual(parseHash(hash), route);
    assert.deepEqual(parseHash(buildHash(route)), route);
  }
});

test('settings without a section parses with a null section', () => {
  assert.deepEqual(parseHash('#/settings'), { name: 'settings', section: null });
});

test('area routes carry the area id', () => {
  for (const id of ['procurement', 'payables', 'projects', 'suppliers', 'group-finance']) {
    const route = { name: 'area', id };
    assert.equal(buildHash(route), `#/area/${id}`);
    assert.deepEqual(parseHash(`#/area/${id}`), route);
    assert.deepEqual(parseHash(buildHash(route)), route);
  }
});

test('report routes carry id, optional tab and optional slice', () => {
  const cases = [
    [{ name: 'report', id: 'invoiced', tab: null, slice: null }, '#/report/invoiced'],
    [{ name: 'report', id: 'invoiced', tab: 'rows', slice: null }, '#/report/invoiced/rows'],
    [{ name: 'report', id: 'paid', tab: 'exports', slice: null }, '#/report/paid/exports'],
    [{ name: 'report', id: 'invoiced', tab: null, slice: 'S001' }, '#/report/invoiced?slice=S001'],
    [{ name: 'report', id: 'invoiced', tab: 'rows', slice: 'cod=fleet' }, '#/report/invoiced/rows?slice=cod%3Dfleet'],
  ];
  for (const [route, hash] of cases) {
    assert.equal(buildHash(route), hash);
    assert.deepEqual(parseHash(hash), route);
    assert.deepEqual(parseHash(buildHash(route)), route);
  }
});

test('an unknown report tab suffix is not found (only rows/exports are tabs)', () => {
  assert.equal(parseHash('#/report/invoiced/bananas').name, 'notFound');
  assert.equal(parseHash('#/report/invoiced/overview').name, 'notFound');
});

test('extra segments after a report tab are not found', () => {
  assert.equal(parseHash('#/report/invoiced/rows/extra').name, 'notFound');
  assert.equal(parseHash('#/report//rows').name, 'notFound');
  assert.equal(parseHash('#/report/invoiced/').name, 'notFound');
});

test('an unknown settings section is not found', () => {
  assert.equal(parseHash('#/settings/bananas').name, 'notFound');
});

test('an empty slice parses as no slice so the round trip is stable', () => {
  assert.deepEqual(parseHash('#/report/invoiced?slice='), {
    name: 'report', id: 'invoiced', tab: null, slice: null,
  });
  assert.equal(buildHash(parseHash('#/report/invoiced?slice=')), '#/report/invoiced');
  assert.deepEqual(parseHash('#/report/invoiced/rows?slice=S001'), {
    name: 'report', id: 'invoiced', tab: 'rows', slice: 'S001',
  });
});

test('admin routes parse with and without a page id', () => {
  assert.deepEqual(parseHash('#/admin'), { name: 'admin', id: null });
  assert.equal(buildHash({ name: 'admin', id: null }), '#/admin');
  const route = { name: 'admin', id: 'data-feeds' };
  assert.equal(buildHash(route), '#/admin/data-feeds');
  assert.deepEqual(parseHash('#/admin/data-feeds'), route);
  assert.deepEqual(parseHash(buildHash(route)), route);
});

test('upcoming routes carry the full upcoming id', () => {
  const route = { name: 'upcoming', id: 'upcoming-vendors-360' };
  assert.equal(buildHash(route), '#/upcoming/upcoming-vendors-360');
  assert.deepEqual(parseHash('#/upcoming/upcoming-vendors-360'), route);
  assert.deepEqual(parseHash(buildHash(route)), route);
});

test('anything else is not found', () => {
  for (const hash of [
    '#/nope',
    '#/area',
    '#/report',
    '#/upcoming',
    '#/home/extra',
    '#/compare/extra',
    '#/favourites/extra',
    '#/downloads/extra',
    '#/settings/appearance/extra',
    '#/admin/data-feeds/extra',
    '#/not-found',
  ]) {
    assert.equal(parseHash(hash).name, 'notFound', hash);
  }
  assert.equal(buildHash({ name: 'notFound' }), '#/not-found');
  assert.equal(parseHash(buildHash({ name: 'notFound' })).name, 'notFound');
});

test('hashForPage sends admin pages to #/admin and other pages to #/report', () => {
  assert.equal(hashForPage({ id: 'invoiced', kind: 'report' }), '#/report/invoiced');
  assert.equal(hashForPage({ id: 'areas', kind: 'reference' }), '#/report/areas');
  assert.equal(hashForPage({ id: 'data-feeds', kind: 'admin' }), '#/admin/data-feeds');
  assert.equal(hashForPage('invoiced'), '#/report/invoiced');
});

test('hashForArea and hashForUpcoming accept objects or bare ids', () => {
  assert.equal(hashForArea({ id: 'payables' }), '#/area/payables');
  assert.equal(hashForArea('payables'), '#/area/payables');
  assert.equal(hashForUpcoming({ id: 'upcoming-no-receipt' }), '#/upcoming/upcoming-no-receipt');
  assert.equal(hashForUpcoming('upcoming-no-receipt'), '#/upcoming/upcoming-no-receipt');
});

test('encoded segments round-trip', () => {
  const route = { name: 'report', id: 'invoiced', tab: 'rows', slice: 'a b&c' };
  assert.deepEqual(parseHash(buildHash(route)), route);
  assert.deepEqual(parseHash('#/report/invoiced/rows?slice=a%20b%26c'), route);
});

test('the scope never appears in a built hash', () => {
  const routes = [
    { name: 'home' },
    { name: 'compare' },
    { name: 'favourites' },
    { name: 'downloads' },
    { name: 'report', id: 'invoiced', tab: 'rows', slice: null },
    { name: 'area', id: 'payables' },
    { name: 'admin', id: 'data-feeds' },
    { name: 'upcoming', id: 'upcoming-vendors-360' },
  ];
  for (const route of routes) {
    assert.doesNotMatch(buildHash(route), /companies|scope/i, buildHash(route));
  }
});
