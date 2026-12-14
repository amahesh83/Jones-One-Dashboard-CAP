// Admin settings (plan step 7.2): only the values an admin has changed. A setting with no row here uses the
// default in `srv/admin-settings-registry.ts`. Removing a row puts the default back. Every change is audited.
namespace jod.settings;

entity Values {
  key name       : String(60);
      value      : String(800) not null; // JSON text of the value, checked against the registry before it is saved
      changed_by : String(255) not null;
      changed_at : Timestamp not null;
}
