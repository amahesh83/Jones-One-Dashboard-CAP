import cds from '@sap/cds';
import { scopeReads } from './scoped-service.ts';

export default class PeopleService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'people', 'People');
    return super.init();
  }
}
