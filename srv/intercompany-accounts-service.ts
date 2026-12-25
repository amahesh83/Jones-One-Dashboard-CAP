import cds from '@sap/cds';
import { accountList, replaceList } from './intercompany-account-list.ts';

export default class IntercompanyAccountsService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('list', () => accountList((cds as any).db));
    // The handler runs inside the request's transaction, so the change and its audit row stand or fall together.
    (this as any).on('upload', (req: any) => replaceList((cds as any).db, req.user.id, req.data.csv));
    return super.init();
  }
}
