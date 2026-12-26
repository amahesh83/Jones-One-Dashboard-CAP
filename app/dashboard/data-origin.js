// AUD-07: whether the figures on a screen are practice data comes from the
// publication itself, never from a fixed label. Each published measure reports
// the source of the load behind it; "synthetic" is practice data.
import { useEffect, useState } from 'react';
import { json } from './api.js';

const MEASURES_URL = 'odata/v4/information/measures()';

// 'synthetic' or 'real' when every known source agrees, 'mixed' when they do
// not, and 'unknown' until the service has said. A screen whose own measure is
// not published yet goes by everything that is, so a practice-only system still
// says so and a system holding real data is never called practice data.
export function originOf(rows, measures) {
  const own = measures
    .map((id) => rows.find((row) => row?.measure === id)?.source)
    .filter(Boolean);
  const sources = own.length ? own : rows.map((row) => row?.source).filter(Boolean);
  if (!sources.length) return 'unknown';
  const practice = sources.filter((source) => source === 'synthetic').length;
  if (practice === sources.length) return 'synthetic';
  return practice ? 'mixed' : 'real';
}

// Practice wording is used only when the publication says so. An unknown source
// is never called practice data, and never called checked either. Where the label
// goes inside a sentence, the caller gives the mixed wording too.
export function originText(origin, practiceText, otherText, mixedText) {
  if (origin === 'synthetic') return practiceText;
  if (origin === 'mixed') return mixedText ?? `Includes synthetic data · ${otherText}`;
  return otherText;
}

// AUD-31: one screen asks for the list once: the shell and the page share the answer, in whichever order they ask.
// Opening another screen, or this one again, or pressing Retry, reads it afresh, so a new publication is seen.
let kept = null;
const screen = () => String(globalThis.location?.hash ?? '').split('?')[0];
export function forgetMeasures() { kept = null; }
globalThis.addEventListener?.('hashchange', () => { if (kept?.screen !== screen()) forgetMeasures(); });

function readMeasures() {
  if (kept?.screen !== screen()) {
    const entry = { screen: screen() };
    entry.read = json(MEASURES_URL).catch((error) => {
      if (kept === entry) forgetMeasures();
      throw error;
    });
    kept = entry;
  }
  return kept.read;
}

// AUD-57: whether a measure has published data, so that a screen does not ask a service that can only refuse.
// Where the list cannot be read or does not name the measure, the screen asks the service as before.
export async function isPublished(measure) {
  try {
    const rows = (await readMeasures())?.value;
    const row = Array.isArray(rows) ? rows.find((item) => item?.measure === measure) : undefined;
    return row?.live_version !== null;
  } catch {
    return true;
  }
}

// AUD-57: the same publication answer for a screen part that must wait for it. `null` until the
// list has answered, so callers do not ask a service that can only refuse. A changed `refresh`
// key (for example Retry after forgetMeasures) reads the list again.
export function useIsPublished(measure, refresh = 0) {
  const [published, setPublished] = useState(null);
  useEffect(() => {
    if (!measure) {
      setPublished(null);
      return undefined;
    }
    let active = true;
    setPublished(null);
    isPublished(measure).then((value) => { if (active) setPublished(value); });
    return () => { active = false; };
  }, [measure, refresh]);
  return published;
}

// AUD-72: the published data behind each report in the menu. A report not named here reads the measure of its
// own name.
const REPORT_MEASURES = {
  'po-overview': ['po-counts', 'open-commitment', 'commitment-ageing', 'lifecycle'],
  'down-payment-summary': ['down-payment-chains'],
  'dpc-chain-list': ['down-payment-chains'],
  'supplier-classes': ['invoiced'],
  'supplier-po-counts': ['po-counts'],
  'fiscal-trend': ['fiscal-periods'],
  'invoiced-by-company': ['invoiced'],
};

// True only when the list names every measure of the report and none has a published version.
export function reportUnpublished(rows, report) {
  return (REPORT_MEASURES[report] ?? [report])
    .every((measure) => rows.some((row) => row?.measure === measure && row.live_version === null));
}

export function useReportUnpublished(report) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let active = true;
    readMeasures()
      .then((result) => { if (active) setRows(result?.value ?? []); })
      // Without the list the menu says nothing about publication; the report states it.
      .catch(() => {});
    return () => { active = false; };
  }, [report]);
  return reportUnpublished(rows, report);
}

export function useDataOrigin(...measures) {
  const [rows, setRows] = useState([]);
  const wanted = measures.length > 0;
  useEffect(() => {
    if (!wanted) return undefined;
    const controller = new globalThis.AbortController();
    readMeasures()
      .then((result) => { if (!controller.signal.aborted) setRows(result?.value ?? []); })
      // The label stays neutral. The page's own reads report their failures.
      .catch(() => {});
    return () => controller.abort();
  }, [wanted]);
  return wanted ? originOf(rows, measures) : 'unknown';
}
