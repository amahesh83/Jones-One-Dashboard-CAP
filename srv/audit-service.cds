using { jod.audit } from '../db/audit';

// Admins only, and read only; and only an admin who has every company the trail can name (decision 26).
@path    : 'audit'
@requires: 'DASH_Admin'
@impl    : './audit-service.ts'
service AuditService {
  @readonly entity Events as projection on audit.Events;
}
