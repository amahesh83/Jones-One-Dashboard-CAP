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

// AUD-31: parts of one screen that ask at the same time share one request.
let pendingMeasures = null;
function readMeasures() {
  pendingMeasures ??= json(MEASURES_URL).finally(() => { pendingMeasures = null; });
  return pendingMeasures;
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
