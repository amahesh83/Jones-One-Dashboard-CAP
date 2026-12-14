import cds from '@sap/cds';
import { feedOf, feedsOf } from './admin-feeds.ts';

export default class FeedsService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('feeds', () => feedsOf((cds as any).db));
    (this as any).on('feed', (req: any) => feedOf((cds as any).db, req.data.table));
    return super.init();
  }
}
