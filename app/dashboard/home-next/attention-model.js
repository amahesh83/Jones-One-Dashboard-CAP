// The two cards' counts and what needs attention on the new Home. Counts of invoice lines only: no money is read.
import { ratioPercent } from '../compare-model.js';
import { buildInvoiceMixModel } from '../home-company-first.js';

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

// `needs` is 'pending', 'unavailable' or { count } of incomplete-origin groups. `figures` are the four figureViews.
// "Nothing needs attention" may only be said when every check has finished and none failed.
export function attentionView({ needs, figures, mix }) {
  const results = figures.map((figure) => figure);
  const pending = needs === 'pending' || mix.state === 'loading' || results.some((item) => item.kind === 'loading');
  const unavailable = needs === 'unavailable' || !['ready', 'partial', 'empty', 'loading'].includes(mix.state)
    || results.some((item) => item.kind === 'error' || item.kind === 'stale');
  const items = [];
  if (needs?.count > 0) items.push({ key: 'origin', count: needs.count });
  const missing = [...new Set(results.flatMap((item) => item.missing ?? []))].sort();
  if (missing.length) items.push({ key: 'missing', codes: missing });
  if (mix.top?.length) items.push({ key: 'no-po', company: mix.top[0] });
  return { items: items.slice(0, ATTENTION_LIMIT), pending, unavailable };
}
