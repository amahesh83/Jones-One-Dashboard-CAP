import cds from '@sap/cds';
import { scopeReads } from './scoped-service.ts';

export default class IncompleteOriginService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'incomplete-origin', 'IncompleteOrigin');
    return super.init();
  }
}
