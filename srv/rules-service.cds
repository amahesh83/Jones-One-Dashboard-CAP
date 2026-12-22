// The read-only rules catalogue (issue #430). Admins only. There is nothing here that changes anything: the
// settings that may be changed are changed through SettingsService.
@path    : 'rules'
@requires: 'DASH_Admin'
@impl    : './rules-service.ts'
service RulesService {
  type Descriptor {
    id               : String(60);
    class            : String(1);    // E existing setting, C candidate, G gated, L invariant, U personal
    area             : String(60);
    group            : String(60);
    steward          : String(40);
    label            : String(120);
    disposition      : String(120);
    status           : String(200);
    summary          : String(200);
    editable         : Boolean;
    consumer_status  : String(30);   // verified | no_active_consumer | not_implemented | gated
    consumer_summary : String(600);
    consumer_files   : String(400);
    consumer_symbols : String(300);
    effective_timing : String(300);  // existing settings only, as are the four below
    help             : String(400);
    default_value    : String(800);  // JSON text
    current_value    : String(800);  // JSON text
    is_default       : Boolean;
    search_text      : String(800);  // lower case, for searching on the screen
  }

  // Every approved rule, in the order of the register.
  function catalogue() returns many Descriptor;
}
