import cds from '@sap/cds';
import { CURRENCY_POLICY, measureInfo } from './admin-information.ts';
import { WORKED_EXAMPLES } from './admin-information-examples.ts';
import { recordQuery } from './audit.ts';
import { measureDating } from './dating.ts';
import { chosenCompanies } from './scope.ts';

export default class InformationService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('measures', () => measureInfo((cds as any).db));
    (this as any).on('examples', () => WORKED_EXAMPLES);
    (this as any).on('currencyPolicy', () => CURRENCY_POLICY);
    (this as any).on('dating', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await measureDating(db, companies);
      await recordQuery(db, req.user.id, 'InformationService.dating', JSON.stringify(req.data));
      return answer;
    });
    return super.init();
  }
}
