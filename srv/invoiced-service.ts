import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { exportRows } from './export.ts';
import { chosenCompanies, limit } from './scope.ts';
import { liveVersion, summarise } from './summary.ts';

export default class InvoicedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // '*' so an entity added later is scoped without anyone remembering to.
    (this as any).before('READ', '*', async (req: any) => {
      const db = (cds as any).db;
      // req.req is this request's own HTTP request, also for one inside a $batch.
      const companies = await chosenCompanies(db, req.user.id, req.req?.query.companies);
      const live = await liveVersion(db, companies);
      limit(req.query, 'company_code', companies);
      limit(req.query, 'version', [live.version]);
      await recordQuery(db, req.user.id, 'Lines', decodeURIComponent(req.req.url));
    });
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summarise(db, companies, req.data.date_from, req.data.date_to);
      await recordQuery(db, req.user.id, 'summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data, 'InvoicedService.Lines'));
    return super.init();
  }
}
