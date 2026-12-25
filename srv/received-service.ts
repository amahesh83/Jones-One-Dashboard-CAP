import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { exportRows } from './export.ts';
import { receivedEurTotals } from './received-eur.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';

export default class ReceivedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'received', 'Events');
    (this as any).on('totalsEur', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await receivedEurTotals(db, companies, req.data);
      await recordQuery(db, req.user.id, 'ReceivedService.totalsEur', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportEvents', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'ReceivedService.Events', this as any));
    (this as any).on('exportLinesEur', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'ReceivedService.LinesEur', this as any));
    return super.init();
  }
}
