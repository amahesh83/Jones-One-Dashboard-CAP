// The two cards' counts and what needs attention on the new Home. Counts of invoice lines only: no money is read.
// The attention share uses only the server's age bands and total; nothing is converted or added here.
import { parseExact, ratioPercent } from '../compare-model.js';
import { buildInvoiceMixModel } from '../home-company-first.js';
import { shareOf } from './model.js';

export function mixView(state, companies) {
  const all = buildInvoiceMixModel({ invoicedState: state, companies });
  if (all.state !== 'ready' && all.state !== 'partial') return { state: all.state, reason: all.reason };
  const { po, nonPo, other } = all.counts;
  const share = (count, total) => ratioPercent(BigInt(count), BigInt(total));
  // Each company by the same rules as the whole; one without a share to show is left out of the list.
  const top = companies.length < 2 ? [] : companies.map((company) => {
    const own = buildInvoiceMixModel({ invoicedState: state, companies: [company] });
    if (own.state !== 'ready' && own.state !== 'partial') return null;
    const without = BigInt(own.counts.nonPo);
    return { code: company.code, name: company.name || company.code, without, total: BigInt(own.denominator) };
  }).filter((row) => row && row.without > 0n)
    // Exact comparison of two shares: a/b against c/d is a*d against c*b.
    .sort((a, b) => {
      const left = a.without * b.total;
      const right = b.without * a.total;
      if (left === right) return a.code.localeCompare(b.code);
      return left > right ? -1 : 1;
    })
    .slice(0, 3)
    .map((row) => ({ code: row.code, name: row.name, share: ratioPercent(row.without, row.total) }));
  return {
    state: all.state, reason: all.reason, po, nonPo, other,
    poShare: share(po, all.denominator), nonPoShare: share(nonPo, all.denominator), top,
  };
}

export const ATTENTION_LIMIT = 4;

const EUR_SHORT_STATES = Object.freeze(['incomplete', 'none']);

// Item 3: the four EUR answers that say Incomplete (missing rate), with what was not converted in each original
// currency. The server's overall rows (company_code '') are used, so a company row is never counted twice.
function eurIncompleteFigures(figures, eur) {
  if (!eur) return [];
  return figures.flatMap((item) => {
    if (item?.kind !== 'eur' || !EUR_SHORT_STATES.includes(item.eur?.state)) return [];
    const rows = (Array.isArray(item.eur.not_converted) ? item.eur.not_converted : [])
      .filter((row) => row && !row.company_code && typeof row.currency === 'string' && row.currency)
      .map((row) => ({
        currency: row.currency,
        amount: typeof row.amount === 'string' ? row.amount : null,
        lines: Number.isFinite(Number(row.lines)) && Number(row.lines) > 0 ? Math.trunc(Number(row.lines)) : 0,
      }));
    return [{
      key: item.figureKey ?? item.key ?? '',
      label: item.label ?? item.figureKey ?? '',
      rows,
    }];
  });
}

// Item 4: the server's 91+ band over the server's total, in the currency and rate type the age card uses.
// An absent 91+ row means no lines in that band, so there is nothing over 90 days old to show.
function over90(age, preferences) {
  if (!age || age.kind !== 'ready') return null;
  const band = (Array.isArray(age.bands) ? age.bands : []).find((item) => item?.key === '91+');
  const total = age.total;
  if (!band || !total) return null;
  const details = {
    currency: age.currency ?? '',
    eurView: Boolean(age.eurView),
    rateType: age.rateType ?? null,
    keyDate: age.keyDate ?? null,
  };
  if (age.eurView) {
    if (band.state === 'missing') return null;
    // A missing rate is Incomplete: never a share of 0% or 100% from partial amounts.
    if (band.state !== 'ready' || total.state !== 'ready') return { key: 'over-90', incomplete: true, ...details };
  }
  if (typeof band.total !== 'string' || typeof total.total !== 'string') return null;
  const older = parseExact(band.total);
  // A zero or negative 91+ band is not an amount over 90 days old.
  if (!older || older.negative || older.magnitude === 0n) return null;
  const share = shareOf(band.total, total.total, preferences);
  return share ? { key: 'over-90', share, ...details } : null;
}

// `needs` is 'pending', 'unavailable' or { count } of incomplete-origin groups. `figures` are the four figureViews.
// `age` is the age card's view of CommitmentAgeingService.summary. `eur` is the Group EUR view.
// "Nothing needs attention" may only be said when every check has finished and none failed.
export function attentionView({ needs, figures, mix, age, eur = false, preferences = null }) {
  const ageKind = age?.kind ?? 'loading';
  const pending = needs === 'pending' || mix.state === 'loading' || ageKind === 'loading'
    || figures.some((item) => item.kind === 'loading');
  const unavailable = needs === 'unavailable'
    || !['ready', 'partial', 'empty', 'loading'].includes(mix.state)
    || (ageKind !== 'loading' && !['ready', 'empty'].includes(ageKind))
    || figures.some((item) => ['error', 'access-denied', 'stale', 'eur-refused'].includes(item.kind));
  const items = [];
  if (needs?.count > 0) items.push({ key: 'origin', count: needs.count });
  const missing = [...new Set(figures.flatMap((item) => item.missing ?? []))].sort();
  if (missing.length) items.push({ key: 'missing', codes: missing });
  const incomplete = eurIncompleteFigures(figures, eur);
  if (incomplete.length) items.push({ key: 'eur-rate', figures: incomplete });
  const share = over90(age, preferences);
  if (share) items.push(share);
  if (mix.top?.length) items.push({ key: 'no-po', company: mix.top[0] });
  return { items: items.slice(0, ATTENTION_LIMIT), pending, unavailable };
}
