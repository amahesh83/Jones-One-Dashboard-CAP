import cds from '@sap/cds';
import { settingValue } from './admin-settings.ts';
import { namesAllowed } from './scope.ts';
import { scopeReads } from './scoped-service.ts';

export default class PeopleService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'people', 'People');
    const creatorDisplay = async (req: any): Promise<boolean> =>
      (await settingValue(req.db ?? (cds as any).db, 'people.show_creator')) === true;

    (this as any).before('READ', ['Creators', 'CreatorsEur'], async (req: any) => {
      if (!(await creatorDisplay(req))) req.reject(403, 'Creator display is switched off');
    });
    (this as any).after('READ', 'Coverage', async (rows: any, req: any) => {
      const list = (Array.isArray(rows) ? rows : [rows]).filter((row: any) => row && ('ids_shown' in row || 'labels_shown' in row));
      if (!list.length) return;
      const shown = await creatorDisplay(req);
      for (const row of list) {
        if ('ids_shown' in row) row.ids_shown = shown;
        if ('labels_shown' in row) row.labels_shown = shown && namesAllowed(req.user);
      }
    });
    // Groups are totals by class: they never carry a creator ID. The IDs are read from Creators, row by row,
    // so that pages and counts are of the rows shown.
    (this as any).before('READ', 'Groups', (req: any) => {
      const select = req.query?.SELECT;
      if (!select) return;
      const columns = select.columns;
      if (!columns || columns.includes('*')) {
        const elements = req.target?.elements ?? {};
        select.columns = Object.keys(elements)
          .filter((name) => name !== 'creator_id' && !elements[name].isAssociation)
          .map((name) => ({ ref: [name] }));
      } else {
        const kept = columns.filter((column: any) => !(Array.isArray(column.ref) && column.ref[0] === 'creator_id'));
        select.columns = kept.length ? kept : [{ ref: ['version'] }];
      }
    });
    (this as any).after('READ', 'Groups', (rows: any) => {
      for (const row of Array.isArray(rows) ? rows : [rows]) if (row) delete row.creator_id;
    });
    return super.init();
  }
}
