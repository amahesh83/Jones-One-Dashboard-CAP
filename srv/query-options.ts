import cds from '@sap/cds';

const UNSUPPORTED_RANKING_FUNCTIONS = new Set(['topcount', 'bottomcount', 'toppercent', 'bottompercent']);

export function isUnsupportedRankingFunction(name: unknown): boolean {
  return typeof name === 'string' && UNSUPPORTED_RANKING_FUNCTIONS.has(name.toLowerCase());
}

// This runs after sign-in but before CAP's OData adapter parses the query. Some ranking
// transformations are rejected by that parser as 501 before service READ handlers can refuse them.
function refuseUnsupportedRankingQuery(req: any, res: any, next: (error?: unknown) => void): void {
  let apply: string[];
  try {
    apply = [...new URL(req.url, 'http://odata.invalid').searchParams.entries()]
      .filter(([name]) => name.toLowerCase() === '$apply')
      .map(([, value]) => value);
  } catch {
    return next();
  }
  const hasRankingTransform = apply.some((value) => {
    const outsideStrings = value.replace(/'(?:[^']|'')*'/g, ' ');
    return /\b(?:topcount|bottomcount|toppercent|bottompercent)\s*\(/i.test(outsideStrings);
  });
  if (hasRankingTransform) {
    return res.status(400).json({
      error: {
        code: 'UnsupportedQueryShape',
        message: 'This OData query shape is not supported',
        '@Common.numericSeverity': 4,
      },
    });
  }
  next();
}

let installed = false;
// Install before service protocol adapters parse OData, and ahead of table-role reads.
export function installQueryOptionGuard(): void {
  if (installed) return;
  installed = true;
  (cds as any).middlewares.add(refuseUnsupportedRankingQuery, { after: 'auth' });
}
