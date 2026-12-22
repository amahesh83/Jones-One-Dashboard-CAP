// The control dials (plan step 7.2). Admins only. Each change is checked against the registry and audited.
@path    : 'settings'
@requires: 'DASH_Admin'
@impl    : './admin-settings-service.ts'
service SettingsService {
  type Setting {
    name          : String(60);
    group         : String(40);
    label         : String(120);
    help          : String(400);
    value         : String(800);       // JSON text: a number, or a list of words
    default_value : String(800);
    is_default    : Boolean;
    changed_by    : String(255);
    changed_at    : Timestamp;
    editable        : Boolean;    // false: set and reset are refused (409 SettingNotEditable)
    consumer_status : String(30); // verified, or no_active_consumer: nothing that runs reads it
  }

  // Every setting there is, with its stored value or else the default, and the default.
  function list() returns many Setting;

  // Sets one setting. `value` is JSON text, for example `5` or `["PO","SCHEDULING_AGREEMENT"]`. A value the measure
  // would refuse is refused here (400); a value equal to the one in force changes and records nothing.
  action set(name : String(60), value : String(800));

  // Puts the default back.
  action reset(name : String(60));
}
