import cds from '@sap/cds';
import { companiesOf } from './access-admin.ts';
import { refuse } from './scope.ts';

// Every company the trail can name: granted to anyone now, ever in staged data, or named in an access change.
async function holdsEveryCompany(db: any, user_id: string): Promise<boolean> {
  const { SELECT } = (cds as any).ql;
  const own = await companiesOf(db, user_id);
  // The database looks for one company the reader lacks; nothing more is read.
  for (const table of ['jod.access.UserCompanies', 'jod.mart.ControlTotals']) {
    const query = SELECT.from(table).columns('company_code').limit(1);
    if ((await db.run(own.length ? query.where({ company_code: { 'not in': own } }) : query)).length) return false;
  }
  // Companies since taken from everyone are still named by the access changes, which are few.
  const held = new Set(own);
  const changes = await db.run(SELECT.from('jod.audit.Events').columns('filter').where({ action: 'access' }));
  return changes.every((change: { filter: string }) => {
    const { added = [], removed = [] } = JSON.parse(change.filter);
    return [...added, ...removed].every((code: string) => held.has(code));
  });
}

export default class AuditService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // The trail names companies, and its text cannot be filtered safely (decision 26): it opens only to an admin
    // who has every company in use, so company scope holds and nothing is left out of what they read.
    (this as any).before('READ', 'Events', async (req: any) => {
      if (!(await holdsEveryCompany((cds as any).db, req.user.id))) {
        refuse(403, 'The audit trail is for an admin who has every company it can name');
      }
    });
    return super.init();
  }
}
