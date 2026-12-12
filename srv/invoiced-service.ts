import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { exportRows } from './export.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { summarise } from './summary.ts';

export default class InvoicedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'invoiced', 'Lines');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summarise(db, companies, req.data.date_from, req.data.date_to);
      await recordQuery(db, req.user.id, 'InvoicedService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data, 'InvoicedService.Lines', this as any));
    return super.init();
  }
}
