// Allowlisted renderer map for Company First presentation panels.
//
// Display configuration is never authority: the integration owner resolves the
// panel id, access, source version and compatible time/units on the server
// before passing props here. Unknown schema, denied access, unsupported and
// unknown kinds are rejected with a visible state instead of rendering data.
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

export function resolvePanelRenderer(panel) {
  if (!panel || typeof panel !== 'object') return null;
  if (panel.schema !== PANEL_SCHEMA) return null;
  if (panel.access === false || panel.denied === true) return null;
  if (panel.compatible === false || panel.sliceSupported === false) return null;
  if (typeof panel.kind !== 'string' || !Object.prototype.hasOwnProperty.call(PANEL_RENDERERS, panel.kind)) return null;
  return PANEL_RENDERERS[panel.kind];
}

export function PanelRenderer({ panel, ...props }) {
  if (!panel || typeof panel !== 'object' || panel.schema !== PANEL_SCHEMA) {
    return <StatePanel state="unsupported" reason="Unknown panel schema; this panel was not rendered." />;
  }
  if (panel.access === false || panel.denied === true) {
    return <StatePanel state="denied" reason="You do not have access to this panel." />;
  }
  const Renderer = typeof panel.kind === 'string' && Object.prototype.hasOwnProperty.call(PANEL_RENDERERS, panel.kind)
    ? PANEL_RENDERERS[panel.kind]
    : null;
  if (!Renderer) {
    return <StatePanel state="unsupported" reason="This panel kind is not supported." />;
  }
  if (panel.compatible === false || panel.sliceSupported === false) {
    return <StatePanel state="unsupported" reason={panel.reason || 'This panel is not supported for the selected time basis, units or slice.'} />;
  }
  if (panel.supported === false) {
    return <StatePanel state="unsupported" reason={panel.reason || 'This panel is not supported for the selected scope.'} />;
  }
  return <Renderer {...props} />;
}

export default PANEL_RENDERERS;
