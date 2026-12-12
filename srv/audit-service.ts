import cds from '@sap/cds';
import { companiesOf } from './access-admin.ts';
import { refuse } from './scope.ts';

// Every company anyone has been given, and every company in the live data.
async function companiesInUse(db: any): Promise<string[]> {
  const { SELECT } = (cds as any).ql;
  const rows = await db.run(SELECT.from('jod.access.UserCompanies').columns('company_code'));
  for (const { measure, version } of await db.run(SELECT.from('jod.mart.Active'))) {
    rows.push(...await db.run(SELECT.from('jod.mart.ControlTotals').columns('company_code').where({ measure, version })));
  }
  return [...new Set<string>(rows.map((row: { company_code: string }) => row.company_code))];
}

export default class AuditService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // The trail names companies, and its text cannot be filtered safely (decision 26): it opens only to an admin
    // who has every company in use, so company scope holds and nothing is left out of what they read.
    (this as any).before('READ', 'Events', async (req: any) => {
      const db = (cds as any).db;
      const own = new Set(await companiesOf(db, req.user.id));
      if (!(await companiesInUse(db)).every((code) => own.has(code))) {
        refuse(403, 'The audit trail is for an admin who has every company in use');
      }
    });
    return super.init();
  }
}
