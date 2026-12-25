import cds from '@sap/cds';
import { partnerList, replacePartnerList } from './intercompany-partner-list.ts';

export default class IntercompanyPartnerListService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('list', () => partnerList((cds as any).db));
    // The handler runs inside the request's transaction, so the change and its audit row stand or fall together.
    (this as any).on('upload', (req: any) => replacePartnerList((cds as any).db, req.user.id, req.data.csv));
    return super.init();
  }
}
