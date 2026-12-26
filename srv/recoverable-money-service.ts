import cds from '@sap/cds';
import { scopeReads } from './scoped-service.ts';

// Read-only projections of the published possible recoverable money rows. The shared guards enforce the caller's
// companies, the live version, version pinning, the ban on association traversal, the name rules and the audit row.
// There is no export function and no write operation for this measure.
export default class RecoverableMoneyService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'recoverable-money', 'RecoverableMoney');
    return super.init();
  }
}
