import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

function oneCompany(value: unknown): boolean {
  if (typeof value !== 'string' || value.toLowerCase() === 'all') return false;
  return /^[A-Za-z0-9]{1,4}$/.test(value);
}

export default class CommitmentAgeingService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'commitment-ageing', 'Snapshot');
    (this as any).before('READ', 'Lines', (req: any) => {
      if (!oneCompany(req.req?.query.companies)) req.reject(400, 'Choose one company for the capped commitment-ageing line list');
    });
    for (const entity of ['Coverage', 'Groups']) {
      (this as any).on(`export${entity}`, (req: any) => exportRows((cds as any).db, req.user, req.data,
        `CommitmentAgeingService.${entity}`, this as any));
    }
    (this as any).on('exportLines', (req: any) => {
      if (!oneCompany(req.data.companies)) return req.reject(400, 'Choose one company for the capped commitment-ageing line list');
      return exportRows((cds as any).db, req.user, req.data, 'CommitmentAgeingService.Lines', this as any);
    });
    return super.init();
  }
}
