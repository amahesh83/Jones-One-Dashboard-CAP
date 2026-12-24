// AUD-59: which supplier-class groups come first when only some are drawn.
// Amounts in different currencies are never compared: groups are ranked inside
// their own basis and currency, and each currency's largest comes before any
// currency's second largest. Company (local) currency is shown before document.

function scaled(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

const byText = (a, b) => String(a).localeCompare(String(b));
const basisOrder = (group) => (group.basis === 'LOCAL' ? 0 : 1);

export function orderSupplierGroups(groups) {
  const scale = Math.max(0, ...groups.map((group) => String(group.invoiced).split('.')[1]?.length ?? 0));
  const ranks = new Map();
  const seen = new Map();
  [...groups]
    .sort((a, b) => {
      const x = scaled(a.invoiced, scale);
      const y = scaled(b.invoiced, scale);
      return x === y ? byText(a.company_code, b.company_code) : x > y ? -1 : 1;
    })
    .forEach((group) => {
      const key = `${group.basis}|${group.currency}`;
      const rank = seen.get(key) ?? 0;
      ranks.set(group, rank);
      seen.set(key, rank + 1);
    });
  return [...groups].sort((a, b) => basisOrder(a) - basisOrder(b)
    || ranks.get(a) - ranks.get(b)
    || byText(a.currency, b.currency));
}
