// Allowlisted renderer map for Company First presentation panels.
//
// Display configuration is never authority: the integration owner resolves the
// panel id, access, source version and compatible time/units on the server
// before passing props here. One shared gate rejects unknown schema, denied
// access, incompatible/unsupported slices and unknown kinds, both for
// `resolvePanelRenderer` and `PanelRenderer`. `panel.data` carries plain
// presentation props/data already fetched by the caller; it is never eval'd,
// fetched or treated as a URL, and explicit component props override it.
import { AgeingChart, ComparisonChart, CompositionChart, TrendChart } from './charts.jsx';
import { CompanyHierarchy } from './company-table.jsx';
import { KpiWidget, StatePanel } from './primitives.jsx';

export const PANEL_SCHEMA = 1;

export const PANEL_RENDERERS = Object.freeze({
  table: CompanyHierarchy,
  trend: TrendChart,
  composition: CompositionChart,
  ageing: AgeingChart,
  comparison: ComparisonChart,
  kpi: KpiWidget,
});

// Shared validation used by both the resolver and the component. Returns
// { ok: true, renderer } or { ok: false, state, reason }.
export function panelGate(panel) {
  if (!panel || typeof panel !== 'object' || Array.isArray(panel)) {
    return { ok: false, state: 'unsupported', reason: 'Unknown panel schema; this panel was not rendered.' };
  }
  if (panel.schema !== PANEL_SCHEMA) {
    return { ok: false, state: 'unsupported', reason: 'Unknown panel schema; this panel was not rendered.' };
  }
  if (panel.access === false || panel.denied === true) {
    return { ok: false, state: 'denied', reason: 'You do not have access to this panel.' };
  }
  if (typeof panel.kind !== 'string' || !Object.prototype.hasOwnProperty.call(PANEL_RENDERERS, panel.kind)) {
    return { ok: false, state: 'unsupported', reason: 'This panel kind is not supported.' };
  }
  if (panel.compatible === false || panel.sliceSupported === false) {
    return {
      ok: false,
      state: 'unsupported',
      reason: typeof panel.reason === 'string' && panel.reason
        ? panel.reason
        : 'This panel is not supported for the selected time basis, units or slice.',
    };
  }
  if (panel.supported === false) {
    return {
      ok: false,
      state: 'unsupported',
      reason: typeof panel.reason === 'string' && panel.reason
        ? panel.reason
        : 'This panel is not supported for the selected scope.',
    };
  }
  return { ok: true, renderer: PANEL_RENDERERS[panel.kind] };
}

export function resolvePanelRenderer(panel) {
  const gate = panelGate(panel);
  return gate.ok ? gate.renderer : null;
}

// Plain presentation data only: an object of props already fetched by the
// owner. Anything else (arrays, class instances, primitives, polluted keys) is
// rejected visibly instead of being spread into a renderer.
export function readPanelData(panel) {
  if (!panel || typeof panel !== 'object' || !Object.prototype.hasOwnProperty.call(panel, 'data')) return {};
  const data = panel.data;
  if (data === undefined || data === null) return {};
  if (typeof data !== 'object' || Array.isArray(data)) return null;
  const proto = Object.getPrototypeOf(data);
  if (proto !== Object.prototype && proto !== null) return null;
  for (const key of Object.keys(data)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return null;
  }
  return data;
}

export function PanelRenderer({ panel, ...props }) {
  const gate = panelGate(panel);
  if (!gate.ok) {
    return <StatePanel state={gate.state} reason={gate.reason} />;
  }
  const data = readPanelData(panel);
  if (data === null) {
    return <StatePanel state="unsupported" reason="Panel data is not a valid presentation object." />;
  }
  const Renderer = gate.renderer;
  return <Renderer {...data} {...props} />;
}

export default PANEL_RENDERERS;
