import cds from '@sap/cds';
import { chosenCompanies, companyNames } from './scope.ts';

export default class CompaniesService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('myCompanies', async (req: any) => {
      const db = (cds as any).db;
      const { SELECT } = (cds as any).ql;
      const codes = await chosenCompanies(db, req.user.id, 'all');
      // Names come from a published load only, never from one that has not been checked and taken live: the\n      // live version that changed last, of whichever measure. T001 is the same company list for every measure.
      const [live] = await db.run(SELECT.from('jod.mart.Active').orderBy('changed_at desc').limit(1));
      let names = new Map<string, string>();
      if (live) {
        const [batch] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: live.measure, version: live.version }));
        names = await companyNames(db, req.user, batch.load_id);
      }
      return codes.map((code) => ({ code, name: names.get(code) ?? null }));
    });
    return super.init();
  }
}