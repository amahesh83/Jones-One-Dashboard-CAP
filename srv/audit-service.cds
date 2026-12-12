using { jod.audit } from '../db/audit';

// Read only, for the named admins (decision 26).
@path    : 'audit'
@requires: 'DASH_Admin'
@impl    : './audit-service.ts'
service AuditService {
  @readonly entity Events as projection on audit.Events;
}
