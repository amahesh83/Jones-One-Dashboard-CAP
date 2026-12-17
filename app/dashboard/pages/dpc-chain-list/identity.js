// A chain row is a complete, unique list entry when it has the three identity fields the
// service publishes as its key. purchase_order is deliberately not part of the identity:
// a chain without a purchase order is valid and is included with the no_purchase_order flag
// (docs/measures/down-payment-chains.md, rule 1).
export const IDENTITY = ['company_code', 'currency', 'chain_id'];

export function identityProblems(rows) {
  const seen = new Map();
  const missing = [];
  const duplicates = new Set();
  for (const row of rows) {
    const blank = IDENTITY.filter((field) => row[field] === null || row[field] === undefined || String(row[field]).trim() === '');
    if (blank.length) missing.push(blank.join(', '));
    const key = IDENTITY.map((field) => String(row[field])).join('|');
    if (seen.has(key)) duplicates.add(key);
    seen.set(key, true);
  }
  return { missing, duplicates: [...duplicates] };
}
