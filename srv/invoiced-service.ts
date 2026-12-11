import cds from '@sap/cds';
import { chosenCompanies, limitToCompanies } from './scope.ts';

export default class InvoicedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // '*' so an entity added later is scoped without anyone remembering to.
    (this as any).before('READ', '*', async (req: any) => {
      // req.req is this request's own HTTP request, also for one inside a $batch.
      const companies = await chosenCompanies((cds as any).db, req.user.id, req.req?.query.companies);
      limitToCompanies(req.query, companies);
    });
    return super.init();
  }
}
