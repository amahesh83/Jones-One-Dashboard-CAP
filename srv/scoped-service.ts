// The read rules every measure's service shares, so a new measure does not copy them: the caller must
// name the companies (scope.ts), reads are on the live version only (or refused if the view is on an older\n// one), and each read leaves an audit row.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { chosenCompanies, limit } from './scope.ts';
import { checkVersion, liveVersion } from './summary.ts';

export function scopeReads(service: any, measure: string, subject: string): void {
  // '*' so an entity added later is scoped without anyone remembering to.
  service.before('READ', '*', async (req: any) => {
    const db = (cds as any).db;
    // req.req is this request's own HTTP request, also for one inside a $batch.
    const companies = await chosenCompanies(db, req.user.id, req.req?.query.companies);
    const live = await liveVersion(db, companies, measure);
    // A view that pages stays on the version it started with: `expected_version` is the one on screen, and a
    // newer live version is 409 so the user is asked to refresh. Left out, the read is of the live version.
    checkVersion(live, req.req?.query.expected_version);
    // Only the companies the live version holds: an authorised company it has no data for is not read.
    limit(req.query, 'company_code', live.published);
    limit(req.query, 'version', [live.version]);
    await recordQuery(db, req.user.id, subject, decodeURIComponent(req.req.url));
  });
}
