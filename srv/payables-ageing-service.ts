import cds from '@sap/cds';
import { scopeReads } from './scoped-service.ts';

// Read-only projections of the published synthetic aggregate buckets and coverage. The shared
// guards enforce the caller's companies, the live version, version pinning, name rules, the ban
// on association traversal and the audit row. age_basis and as_of are passed through exactly as
// published: there is no default or inference here, and no export function exists for this measure.
export default class PayablesAgeingService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'payables-ageing', 'PayablesAgeing');
    return super.init();
  }
}
