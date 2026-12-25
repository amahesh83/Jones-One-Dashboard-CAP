import cds from '@sap/cds';
import { eurOverview } from './admin-eur-status.ts';
import { listSettings, resetSetting, setSetting } from './admin-settings.ts';
import { recordQuery } from './audit.ts';

export default class SettingsService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('list', () => listSettings((cds as any).db));
    (this as any).on('eurStatus', async (req: any) => {
      const db = (cds as any).db;
      const answer = await eurOverview(db);
      await recordQuery(db, req.user.id, 'SettingsService.eurStatus', '{}');
      return answer;
    });
    // The handlers run inside the request's transaction, so a change and its audit row stand or fall together.
    (this as any).on('set', async (req: any) => {
      await setSetting((cds as any).db, req.user.id, req.data.name, req.data.value);
    });
    (this as any).on('reset', async (req: any) => {
      await resetSetting((cds as any).db, req.user.id, req.data.name);
    });
    return super.init();
  }
}
