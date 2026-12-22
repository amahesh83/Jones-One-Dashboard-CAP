// Native <dialog> focus-trap contracts for the remaining Company First dialogs.
// Source contracts only: synthetic fixtures, no browser and no SAP data. The
// real Tab/Shift+Tab and Escape behaviour is covered by
// e2e/native-dialog-traps.spec.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const SITES = [
  {
    name: 'FilterDialog (scope.jsx)',
    file: '../app/dashboard/scope.jsx',
    importPath: './focus-trap.js',
    open: /if \(!dialog\.open\) dialog\.showModal\(\);/,
    close: /onCancel=\{\(event\) => \{ event\.preventDefault\(\); onClose\?\.\(\);/,
    initialFocus: /\(focusTarget \?\? dialog\.querySelector\('button, input, select'\)\)\?\.focus\(\);/,
    returnFocus: /requestAnimationFrame\(\(\) => openerRef\.current\?\.focus\(\)\)/,
  },
  {
    name: 'AgedLinesDrawer (area-page.jsx)',
    file: '../app/dashboard/area-page.jsx',
    importPath: './focus-trap.js',
    open: /if \(!dialog\.open\) dialog\.showModal\(\);/,
    close: /onCancel=\{\(event\) => \{ event\.preventDefault\(\); onClose\(\);/,
    initialFocus: /requestAnimationFrame\(\(\) => headingRef\.current\?\.focus\(\)\)/,
    returnFocus: /openerRef\.current\.focus\(\)/,
  },
  {
    name: 'JoDialog (compare-common.jsx)',
    file: '../app/dashboard/compare-common.jsx',
    importPath: './focus-trap.js',
    open: /if \(!dialog\.open\) dialog\.showModal\(\);/,
    close: /onCancel=\{\(event\) => \{ event\.preventDefault\(\); onCloseRef\.current\?\.\(\);/,
    initialFocus: /\(focusable \?\? dialog\)\.focus\?\.\(\);/,
    returnFocus: /if \(opener instanceof HTMLElement && opener\.isConnected\) opener\.focus\(\);/,
  },
  {
    name: 'Snapshots rollback dialog (pages/snapshots/index.jsx)',
    file: '../app/dashboard/pages/snapshots/index.jsx',
    importPath: '../../focus-trap.js',
    open: /if \(confirmation && !dialog\.current\.open\) dialog\.current\.showModal\(\);/,
    close: /onCancel=\{cancelRollback\}/,
    initialFocus: /<button className="btn" type="button" autoFocus/,
    returnFocus: /overviewTitle\.current\?\.focus\(\)/,
  },
];

for (const site of SITES) {
  test(`${site.name} imports the shared trap, keeps dialog semantics and cleans up the Tab listener`, () => {
    const source = readFileSync(new URL(site.file, import.meta.url), 'utf8');
    assert.ok(source.includes(`import { resolveTabTarget } from '${site.importPath}';`), 'shared helper import');
    assert.match(source, site.open, 'native modal open preserved');
    assert.match(source, site.close, 'Escape/cancel close preserved');
    assert.match(source, site.initialFocus, 'initial focus preserved');
    assert.match(source, site.returnFocus, 'focus return preserved');

    assert.match(source, /if \(event\.defaultPrevented \|\| event\.key !== 'Tab'\) return;/);
    assert.match(source, /if \(!dialog\?\.open\) return;|if \(!node\?\.open\) return;/);
    assert.match(source, /resolveTabTarget\((?:dialog|node), document\.activeElement, event\.shiftKey\)/);
    assert.match(source, /if \(!action\?\.preventDefault\) return;/);
    assert.match(source, /event\.preventDefault\(\);/);
    assert.match(source, /action\.target\.focus\?\.\(\)/);
    assert.match(source, /document\.addEventListener\('keydown', onKeyDown\)/);
    assert.match(source, /return \(\) => document\.removeEventListener\('keydown', onKeyDown\)/);
  });
}

test('snapshots trap listener is active only while the rollback confirmation is open', () => {
  const source = readFileSync(new URL('../app/dashboard/pages/snapshots/index.jsx', import.meta.url), 'utf8');
  assert.match(source, /useEffect\(\(\) => \{\s+if \(!confirmation\) return undefined;/);
  assert.match(source, /document\.removeEventListener\('keydown', onKeyDown\);\s+\}, \[confirmation\]\);/);
});

test('each native dialog has exactly one Tab listener and does not duplicate a manual trap selector', () => {
  for (const site of SITES) {
    const source = readFileSync(new URL(site.file, import.meta.url), 'utf8');
    assert.equal((source.match(/resolveTabTarget\(/g) || []).length, 1, `${site.name}: one trap call`);
    assert.equal((source.match(/addEventListener\('keydown', onKeyDown\)/g) || []).length, 1, `${site.name}: one listener`);
    assert.doesNotMatch(source, /const controls = \[\.\.\./);
  }
});
