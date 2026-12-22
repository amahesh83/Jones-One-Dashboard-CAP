// Native <dialog> Modal focus-trap contracts (app/dashboard/ui.jsx).
// The shared Modal is used by ExportDialog, Downloads and My workspace.
// Chromium leaves a native modal for document.body on Shift+Tab from the first
// control; Modal must use the shared focus-trap helpers and wire them to all
// boundary cases. Synthetic DOM fakes and source contracts only: no browser,
// no SAP data. The browser regression lives in
// e2e/native-modal-focus-trap.spec.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolveTabTarget } from '../app/dashboard/focus-trap.js';

const source = readFileSync(new URL('../app/dashboard/ui.jsx', import.meta.url), 'utf8');

function modalSource() {
  const start = source.indexOf('export function Modal(');
  assert.notEqual(start, -1, 'Modal export is present');
  const end = source.indexOf('\n}\n', start);
  assert.notEqual(end, -1, 'Modal function ends');
  return source.slice(start, end + 3);
}

function fakeElement({ id, parent = null } = {}) {
  return {
    id,
    parent,
    getAttribute() { return null; },
    closest() { return null; },
    getClientRects() { return [{}]; },
    focus() { this.focused = true; },
  };
}

function fakeDialog(controls = [], children = []) {
  const dialog = {
    id: 'dialog',
    querySelectorAll() { return controls; },
    contains(node) { return node === dialog || controls.includes(node) || children.includes(node); },
    getAttribute() { return null; },
    getClientRects() { return [{}]; },
    focus() { dialog.focused = true; },
  };
  return dialog;
}

test('Modal uses the shared focus-trap helper for document Tab boundaries and cleanup', () => {
  const modal = modalSource();
  assert.match(source, /import \{ resolveTabTarget \} from '\.\/focus-trap\.js';/);
  assert.match(modal, /if \(event\.defaultPrevented\) return;/);
  assert.match(modal, /event\.key !== 'Tab'/);
  assert.match(modal, /event\.altKey \|\| event\.ctrlKey \|\| event\.metaKey/);
  assert.match(modal, /resolveTabTarget\(dialog, document\.activeElement, event\.shiftKey\)/);
  assert.match(modal, /event\.preventDefault\(\);/);
  assert.match(modal, /action\.target\.focus\?\.\(\)/);
  assert.match(modal, /document\.addEventListener\('keydown', onKeyDown\)/);
  assert.match(modal, /document\.removeEventListener\('keydown', onKeyDown\)/);
  assert.equal((modal.match(/addEventListener\('keydown'/g) || []).length, 1);
  assert.equal((modal.match(/removeEventListener\('keydown'/g) || []).length, 1);

  // Native dialog lifecycle, scroll lock, Escape via cancel, explicit modal
  // semantics and focus return are preserved.
  assert.match(modal, /if \(!dialog\.open\) dialog\.showModal\(\);/);
  assert.match(modal, /if \(dialog\.open\) dialog\.close\(\);/);
  assert.match(modal, /document\.documentElement\.classList\.add\('modal-open'\)/);
  assert.match(modal, /document\.documentElement\.classList\.remove\('modal-open'\)/);
  assert.match(modal, /const opener = document\.activeElement;/);
  assert.match(modal, /returnFocusRef\?\.current \?\? opener/);
  assert.match(modal, /target instanceof HTMLElement && target\.isConnected/);
  assert.match(modal, /target\.focus\(\);/);
  assert.match(modal, /onCancel=\{\(event\) => \{ event\.preventDefault\(\); onClose\(\); \}\}/);
  assert.doesNotMatch(modal, /event\.key === 'Escape'/, 'Escape stays with the native cancel event');
  assert.match(modal, /aria-modal="true"/);
  assert.match(modal, /tabIndex=\{-1\}/);
});

test('native modal first/last/container/outside Tab boundaries wrap inside the dialog', () => {
  const close = fakeElement({ id: 'close' });
  const csv = fakeElement({ id: 'csv' });
  const excel = fakeElement({ id: 'excel' });
  const cancel = fakeElement({ id: 'cancel' });
  const download = fakeElement({ id: 'download' });
  const nonControl = fakeElement({ id: 'non-control' });
  const outside = fakeElement({ id: 'outside' });
  const dialog = fakeDialog([close, csv, excel, cancel, download], [nonControl]);

  // Shift+Tab from the first control wraps to the last (Chromium otherwise
  // drops focus to document.body).
  assert.deepEqual(resolveTabTarget(dialog, close, true), { preventDefault: true, target: download });
  // Tab from the last control wraps to the first.
  assert.deepEqual(resolveTabTarget(dialog, download, false), { preventDefault: true, target: close });
  // Middle controls keep the browser's natural movement.
  assert.equal(resolveTabTarget(dialog, close, false), null);
  assert.equal(resolveTabTarget(dialog, csv, false), null);
  assert.equal(resolveTabTarget(dialog, cancel, true), null);
  // Dialog container, a non-control child and focus outside wrap to first/last.
  assert.deepEqual(resolveTabTarget(dialog, dialog, false), { preventDefault: true, target: close });
  assert.deepEqual(resolveTabTarget(dialog, dialog, true), { preventDefault: true, target: download });
  assert.deepEqual(resolveTabTarget(dialog, nonControl, false), { preventDefault: true, target: close });
  assert.deepEqual(resolveTabTarget(dialog, nonControl, true), { preventDefault: true, target: download });
  assert.deepEqual(resolveTabTarget(dialog, outside, false), { preventDefault: true, target: close });
  assert.deepEqual(resolveTabTarget(dialog, outside, true), { preventDefault: true, target: download });
});

test('zero focusables stay prevented inside the dialog and a single focusable wraps to itself', () => {
  const outside = fakeElement({ id: 'outside' });
  const empty = fakeDialog([]);
  assert.deepEqual(resolveTabTarget(empty, empty, false), { preventDefault: true, target: empty });
  assert.deepEqual(resolveTabTarget(empty, empty, true), { preventDefault: true, target: empty });
  assert.deepEqual(resolveTabTarget(empty, outside, false), { preventDefault: true, target: empty });
  assert.deepEqual(resolveTabTarget(empty, outside, true), { preventDefault: true, target: empty });

  const only = fakeElement({ id: 'only' });
  const single = fakeDialog([only]);
  assert.deepEqual(resolveTabTarget(single, only, false), { preventDefault: true, target: only });
  assert.deepEqual(resolveTabTarget(single, only, true), { preventDefault: true, target: only });
  assert.deepEqual(resolveTabTarget(single, single, false), { preventDefault: true, target: only });
  assert.deepEqual(resolveTabTarget(single, outside, true), { preventDefault: true, target: only });
});
