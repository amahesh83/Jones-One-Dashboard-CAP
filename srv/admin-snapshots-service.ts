import cds from '@sap/cds';
import { republish, rollback, snapshotOverview, snapshotVersions } from './admin-snapshots.ts';

export default class SnapshotsService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('overview', () => snapshotOverview((cds as any).db));
    (this as any).on('versions', (req: any) => snapshotVersions((cds as any).db, req.data.measure));
    // Not named `rollback`: CAP uses that event name itself, and a refusal would then be answered by this handler.
    // Runs inside the request's transaction, so the pointer move and its audit row stand or fall together.
    (this as any).on('rollbackMeasure', async (req: any) => {
      const { measure, expected_live_version, expected_target_version } = req.data;
      await rollback((cds as any).db, req.user.id, measure, expected_live_version, expected_target_version);
    });
    (this as any).on('republishMeasure', async (req: any) => {
      const { measure, expected_live_version, expected_target_version } = req.data;
      await republish((cds as any).db, req.user.id, measure, expected_live_version, expected_target_version);
    });
    return super.init();
  }
}
