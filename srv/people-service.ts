import cds from '@sap/cds';
import { settingValue } from './admin-settings.ts';
import { scopeReads } from './scoped-service.ts';

function withoutCreator(row: any): any {
  const copy = { ...row };
  delete copy.creator_id;
  return copy;
}

export default class PeopleService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'people', 'People');
    (this as any).before('READ', 'Groups', async (req: any) => {
      const db = req.db ?? (cds as any).db;
      if ((await settingValue(db, 'people.show_creator')) === true) return;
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
    (this as any).after('READ', 'Groups', async (rows: any, req: any) => {
      if (!Array.isArray(rows) || !rows.length) return rows;
      const db = req.db ?? (cds as any).db;
      if ((await settingValue(db, 'people.show_creator')) !== true) {
        for (const row of rows) delete row.creator_id;
        return rows;
      }
      const versions = [...new Set(rows.map((row: any) => row.version))] as number[];
      const { SELECT } = (cds as any).ql;
      const versionRows: any[] = await db.run(SELECT.from('jod.mart.Versions')
        .columns('version', 'load_id').where({ measure: 'people', version: { in: versions } }));
      const loadByVersion = new Map<number, string>(versionRows.map((row: any) => [row.version, row.load_id]));
      const loadIds = [...new Set(versionRows.map((row: any) => row.load_id))] as string[];
      const details: any[] = loadIds.length ? await db.run(SELECT.from('jod.core.PeopleCreatorGroups')
        .where({ load_id: { in: loadIds } })) : [];
      const byGroup = new Map<string, any[]>();
      for (const detail of details) {
        const key = [detail.load_id, detail.company_code, detail.document_kind, detail.currency_code, detail.classification].join('\u0000');
        const list = byGroup.get(key) ?? [];
        list.push(detail);
        byGroup.set(key, list);
      }
      const out = rows.flatMap((row: any) => {
        const load_id = loadByVersion.get(row.version);
        const key = [load_id, row.company_code, row.document_kind, row.currency_code, row.classification].join('\u0000');
        const matches = load_id ? (byGroup.get(key) ?? []) : [];
        if (!matches.length) return [withoutCreator(row)];
        return matches.map((detail) => ({
          ...row,
          amount_text: detail.amount_text,
          documents: detail.documents,
          basis: detail.basis,
          label: detail.label,
          ruleset: detail.ruleset,
          creator_id: detail.creator_id,
        }));
      });
      rows.splice(0, rows.length, ...out);
      return rows;
    });
    return super.init();
  }
}
