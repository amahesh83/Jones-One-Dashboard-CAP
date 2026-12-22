// Shared modal focus-trap helpers for the report shell dialogs.
//
// The dialog container is focusable (tabIndex=-1) and receives focus when the
// dialog opens. Browsers treat that container as a normal focus stop for
// sequential navigation, so Shift+Tab from the container can move to a control
// behind the modal. These helpers treat the container itself as the first and
// last boundary:
//   - Tab from the container goes to the first focusable control.
//   - Shift+Tab from the container goes to the last focusable control.
//   - Shift+Tab from the first control wraps to the last.
//   - Tab from the last control wraps to the first.
//   - Focus outside the container is pulled back to the first/last control.
//   - With zero focusable controls, Tab is prevented and focus stays inside.
//
// Pure DOM helpers: no React and no module state, so they can be unit tested
// without a browser and reused by any dialog in this lane.

export const FOCUSABLE_SELECTOR = [
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'button:not([disabled])',
  '[href]',
  'iframe',
  'object',
  'embed',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

// True when an element can receive sequential keyboard focus right now.
export function isTabbable(element) {
  if (!element) return false;
  if (element.disabled || element.hidden) return false;
  const attribute = typeof element.getAttribute === 'function'
    ? (name) => element.getAttribute(name)
    : () => null;
  if (attribute('aria-hidden') === 'true') return false;
  if (attribute('hidden') !== null && attribute('hidden') !== undefined) return false;
  const tabindex = attribute('tabindex');
  if (tabindex !== null && tabindex !== undefined && String(tabindex).trim() !== '') {
    const parsed = Number(tabindex);
    if (!Number.isFinite(parsed) || parsed < 0) return false;
  }
  if (typeof element.closest === 'function'
    && element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  if (typeof element.getClientRects === 'function') {
    const rects = element.getClientRects();
    if (!rects || rects.length === 0) return false;
  }
  return true;
}

// Focusable, visible controls inside the dialog, in DOM order.
export function focusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  let nodes;
  try {
    nodes = [...container.querySelectorAll(FOCUSABLE_SELECTOR)];
  } catch {
    return [];
  }
  return nodes.filter(isTabbable);
}

// Decide what Tab / Shift+Tab should do while a modal is open.
// Returns null when the browser's natural next/previous focus is inside the
// dialog and should be allowed, otherwise { preventDefault: true, target }.
export function resolveTabTarget(container, active, shiftKey) {
  if (!container) return null;
  const controls = focusableElements(container);
  const first = controls[0] ?? null;
  const last = controls[controls.length - 1] ?? null;
  const inside = Boolean(
    active && typeof container.contains === 'function' && container.contains(active),
  );
  if (controls.length === 0) {
    // Keep focus inside the dialog; never let Tab escape to the page behind.
    return { preventDefault: true, target: inside ? active : container };
  }
  if (!inside || active === container || !controls.includes(active)) {
    return { preventDefault: true, target: shiftKey ? last : first };
  }
  if (shiftKey && active === first) return { preventDefault: true, target: last };
  if (!shiftKey && active === last) return { preventDefault: true, target: first };
  return null;
}
