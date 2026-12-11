using { jod.audit } from '../db/audit';

// Admins only, and read only.
@path    : 'audit'
@requires: 'DASH_Admin'
service AuditService {
  @readonly entity Events as projection on audit.Events;
}
