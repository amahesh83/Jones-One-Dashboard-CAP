import cds from '@sap/cds';
import { createRequire } from 'node:module';

const express = createRequire(import.meta.url)('express') as any;

const UNSUPPORTED_RANKING_FUNCTIONS = new Set(['topcount', 'bottomcount', 'toppercent', 'bottompercent']);

export function isUnsupportedRankingFunction(name: unknown): boolean {
  return typeof name === 'string' && UNSUPPORTED_RANKING_FUNCTIONS.has(name.toLowerCase());
}

function hasUnsupportedRankingApply(url: string): boolean {
  let apply: string[];
  try {
    apply = [...new URL(url, 'http://odata.invalid').searchParams.entries()]
      .filter(([name]) => name.toLowerCase() === '$apply')
      .map(([, value]) => value);
  } catch {
    return false;
  }
  return apply.some((value) => {
    const outsideStrings = value.replace(/'(?:[^']|'')*'/g, ' ');
    return /\b(?:topcount|bottomcount|toppercent|bottompercent)\s*\(/i.test(outsideStrings);
  });
}

function unsupportedShapeResponse(res: any): any {
  return res.status(400).json({
    error: {
      code: 'UnsupportedQueryShape',
      message: 'This OData query shape is not supported',
      '@Common.numericSeverity': 4,
    },
  });
}

const batchJsonParser = express.text({
  ...((cds as any).env.server.body_parser ?? {}),
  type: 'application/json',
});

// Run after sign-in but before CAP's OData adapter parses a URL. Some ranking transformations
// are rejected by that parser as 501 before service READ handlers can refuse them.
function refuseUnsupportedRankingQuery(req: any, res: any, next: (error?: unknown) => void): void {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(req.url, 'http://odata.invalid');
  } catch {
    return next();
  }
  if (hasUnsupportedRankingApply(req.url)) return unsupportedShapeResponse(res);

  // CAP dispatches JSON batch subrequests through an internal router, so the top-level URL does
  // not contain their query options. Parse the bounded JSON body here, after auth and before CAP
  // dispatches any subrequest. CAP's own body parser recognizes the resulting object.
  if (!parsedUrl.pathname.toLowerCase().endsWith('/$batch')
    || !req.headers['content-type']?.includes('application/json')) return next();

  const inspectBatch = (): void => {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (error) {
        next(Object.assign(new Error('Invalid JSON body'), { status: 400, statusCode: 400, cause: error }));
        return;
      }
    }
    if (body && typeof body === 'object' && Array.isArray(body.requests)
      && body.requests.some((request: any) => typeof request?.url === 'string' && hasUnsupportedRankingApply(request.url))) {
      unsupportedShapeResponse(res);
      return;
    }
    if (body !== undefined) req.body = body;
    next();
  };

  if (req.body === undefined) return batchJsonParser(req, res, (error: unknown) => {
    if (error) return next(error);
    inspectBatch();
  });
  inspectBatch();
}

let installed = false;
// Install before service protocol adapters parse OData, and ahead of table-role reads.
export function installQueryOptionGuard(): void {
  if (installed) return;
  installed = true;
  (cds as any).middlewares.add(refuseUnsupportedRankingQuery, { after: 'auth' });
}
