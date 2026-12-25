import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { summariseAgeing } from './commitment-ageing-summary.ts';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';
import { chosenCompanies, refuse } from './scope.ts';

function oneCompany(value: unknown): boolean {
  if (typeof value !== 'string' || value.toLowerCase() === 'all') return false;
  return /^[A-Za-z0-9]{1,4}$/.test(value);
}

export default class CommitmentAgeingService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'commitment-ageing', 'Snapshot');
    (this as any).before('READ', ['Lines', 'LinesEur'], (req: any) => {
      if (!oneCompany(req.req?.query.companies)) req.reject(400, 'Choose one company for the commitment-ageing line list');
    });
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summariseAgeing(db, companies, req.data);
      await recordQuery(db, req.user.id, 'CommitmentAgeingService.summary', JSON.stringify(req.data));
      return answer;
    });
    for (const entity of ['Coverage', 'Groups', 'GroupsEur']) {
      (this as any).on(`export${entity}`, (req: any) => exportRows((cds as any).db, req.user, req.data,
        `CommitmentAgeingService.${entity}`, this as any));
    }
    (this as any).on('exportLines', (req: any) => {
      if (!oneCompany(req.data.companies)) return req.reject(400, 'Choose one company for the commitment-ageing line list');
      // A build from before the line cap was removed kept only a company's first 5,000 lines. A file of those would
      // pass the export limit and call itself the complete list, so none is made.
      return exportRows((cds as any).db, req.user, req.data, 'CommitmentAgeingService.Lines', this as any,
        async ({ version, published }) => {
          const cut = await (cds as any).db.run((cds as any).ql.SELECT.from('jod.mart.CommitmentAgeingCoverage')
            .columns('company_code').where({ version, company_code: { in: published }, lines_truncated: true }));
          if (cut.length) refuse(422, 'The stored line list for this company is incomplete (first 5,000 lines only), '
            + 'so no file is made', 'LineListIncomplete');
        });
    });
    (this as any).on('exportLinesEur', (req: any) => {
      if (!oneCompany(req.data.companies)) return req.reject(400, 'Choose one company for the commitment-ageing line list');
      return exportRows((cds as any).db, req.user, req.data, 'CommitmentAgeingService.LinesEur', this as any);
    });
    return super.init();
  }
}
