// Shared report shell modal focus trap contracts.
// Synthetic DOM fakes only: no browser, no SAP data. The Playwright regression
// in e2e/modal-focus-trap.spec.js exercises the real report dialogs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FOCUSABLE_SELECTOR,
  focusableElements,
  isTabbable,
  resolveTabTarget,
} from '../app/dashboard/focus-trap.js';

function fakeElement({
  id = 'el',
  disabled = false,
  hidden = false,
  ariaHidden = null,
  tabindex = null,
  rects = 1,
  parent = null,
} = {}) {
  const element = {
    id,
    disabled,
    hidden,
    parent,
    getAttribute(name) {
      if (name === 'tabindex') return tabindex === null ? null : String(tabindex);
      if (name === 'aria-hidden') return ariaHidden === null ? null : String(ariaHidden);
      if (name === 'hidden') return hidden ? '' : null;
      return null;
    },
    closest(selector) {
      let node = element;
      while (node) {
        if (selector.includes('[hidden]') && node.hidden) return node;
        if (selector.includes('[inert]') && node.inert) return node;
        if (selector.includes('[aria-hidden="true"]')
          && node.getAttribute?.('aria-hidden') === 'true') return node;
        node = node.parent;
      }
      return null;
    },
    getClientRects() {
      return Array.from({ length: rects }, () => ({}));
    },
  };
  return element;
}

function fakeContainer(candidates = [], otherChildren = []) {
  const container = {
    id: 'dialog',
    querySelectorAll() {
      return candidates;
    },
    contains(node) {
      return node === container || candidates.includes(node) || otherChildren.includes(node);
    },
    getAttribute() {
      return null;
    },
    getClientRects() {
      return [{}];
    },
    focus() {},
  };
  return container;
}

test('focus trap selector covers real controls and excludes disabled or negative-tabindex nodes', () => {
  assert.match(FOCUSABLE_SELECTOR, /input:not\(\[disabled\]\)/);
  assert.match(FOCUSABLE_SELECTOR, /select:not\(\[disabled\]\)/);
  assert.match(FOCUSABLE_SELECTOR, /textarea:not\(\[disabled\]\)/);
  assert.match(FOCUSABLE_SELECTOR, /button:not\(\[disabled\]\)/);
  assert.match(FOCUSABLE_SELECTOR, /\[href\]/);
  assert.match(FOCUSABLE_SELECTOR, /\[tabindex\]:not\(\[tabindex="-1"\]\)/);

  assert.equal(isTabbable(fakeElement()), true);
  assert.equal(isTabbable(fakeElement({ disabled: true })), false);
  assert.equal(isTabbable(fakeElement({ hidden: true })), false);
  assert.equal(isTabbable(fakeElement({ ariaHidden: 'true' })), false);
  assert.equal(isTabbable(fakeElement({ tabindex: -1 })), false);
  assert.equal(isTabbable(fakeElement({ tabindex: 0 })), true);
  assert.equal(isTabbable(fakeElement({ rects: 0 })), false);
  assert.equal(isTabbable(null), false);

  const hiddenParent = fakeElement({ hidden: true });
  const child = fakeElement({ parent: hiddenParent });
  assert.equal(isTabbable(child), false, 'a control inside a hidden ancestor is skipped');

  const candidates = [
    fakeElement({ id: 'disabled', disabled: true }),
    fakeElement({ id: 'hidden', hidden: true }),
    fakeElement({ id: 'first' }),
    fakeElement({ id: 'last' }),
    fakeElement({ id: 'negative', tabindex: -1 }),
  ];
  const container = fakeContainer(candidates);
  assert.deepEqual(focusableElements(container).map((node) => node.id), ['first', 'last']);
  assert.deepEqual(focusableElements(null), []);
});

test('container as initial focus cannot escape: Tab goes to first, Shift+Tab to last', () => {
  const first = fakeElement({ id: 'first' });
  const middle = fakeElement({ id: 'middle' });
  const last = fakeElement({ id: 'last' });
  const container = fakeContainer([first, middle, last]);

  const forward = resolveTabTarget(container, container, false);
  assert.equal(forward.preventDefault, true);
  assert.equal(forward.target, first);

  const backward = resolveTabTarget(container, container, true);
  assert.equal(backward.preventDefault, true);
  assert.equal(backward.target, last);
});

test('first/last wrap and middle controls keep natural browser movement', () => {
  const first = fakeElement({ id: 'first' });
  const middle = fakeElement({ id: 'middle' });
  const last = fakeElement({ id: 'last' });
  const container = fakeContainer([first, middle, last]);

  assert.equal(resolveTabTarget(container, first, true).target, last);
  assert.equal(resolveTabTarget(container, last, false).target, first);
  assert.equal(resolveTabTarget(container, first, false), null);
  assert.equal(resolveTabTarget(container, middle, false), null);
  assert.equal(resolveTabTarget(container, middle, true), null);
  assert.equal(resolveTabTarget(container, last, true), null);
});

test('focus outside or on a non-control child wraps to first/last', () => {
  const first = fakeElement({ id: 'first' });
  const last = fakeElement({ id: 'last' });
  const outside = fakeElement({ id: 'outside' });
  const nonControlChild = fakeElement({ id: 'body-copy' });
  const container = fakeContainer([first, last], [nonControlChild]);

  const forward = resolveTabTarget(container, outside, false);
  assert.equal(forward.preventDefault, true);
  assert.equal(forward.target, first);

  const backward = resolveTabTarget(container, outside, true);
  assert.equal(backward.preventDefault, true);
  assert.equal(backward.target, last);

  assert.equal(resolveTabTarget(container, nonControlChild, false).target, first);
  assert.equal(resolveTabTarget(container, nonControlChild, true).target, last);
});

test('zero focusables and a single focusable stay inside the dialog with no focus loss', () => {
  const empty = fakeContainer([]);
  const fromContainer = resolveTabTarget(empty, empty, false);
  assert.equal(fromContainer.preventDefault, true);
  assert.equal(fromContainer.target, empty);

  const outside = fakeElement({ id: 'outside' });
  const fromOutside = resolveTabTarget(empty, outside, true);
  assert.equal(fromOutside.preventDefault, true);
  assert.equal(fromOutside.target, empty, 'focus moves to the dialog container, not the page');

  const only = fakeElement({ id: 'only' });
  const single = fakeContainer([only]);
  assert.equal(resolveTabTarget(single, only, false).target, only);
  assert.equal(resolveTabTarget(single, only, true).target, only);
  assert.equal(resolveTabTarget(single, single, false).target, only);
});

test('report-frame uses the shared trap, closes on Escape, restores opener and cleans up', () => {
  const source = readFileSync(new URL('../app/dashboard/report-frame.jsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ resolveTabTarget \} from '\.\/focus-trap\.js';/);
  assert.match(source, /resolveTabTarget\(dialog, document\.activeElement, event\.shiftKey\)/);
  assert.match(source, /if \(event\.key === 'Escape'\)/);
  assert.match(source, /onCloseRef\.current\?\.\(\)/);
  assert.match(source, /openerRef\.current\?\.focus\?\.\(\)/);
  assert.match(source, /document\.addEventListener\('keydown', onKeyDown\)/);
  assert.match(source, /return \(\) => document\.removeEventListener\('keydown', onKeyDown\)/);
  assert.doesNotMatch(
    source,
    /const controls = \[\.\.\.\(dialogRef\.current\?\.querySelectorAll/,
    'old inline trap selector is gone',
  );
  assert.match(source, /useModalFocus\(drawerVisible, drawerRef, closeDrawerRef\)/);
  assert.match(source, /useModalFocus\(definitionOpen, definitionRef, closeDefinitionRef\)/);
  assert.match(source, /useModalFocus\(coverageOpen, coverageRef, closeCoverageRef\)/);
  assert.equal((source.match(/role="dialog"/g) || []).length, 3);
  assert.equal((source.match(/aria-modal="true"/g) || []).length, 3);
  assert.equal((source.match(/tabIndex=\{-1\}/g) || []).length >= 3, true);
});
