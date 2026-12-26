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

  // The live reports in group currency EUR, for each rate type (srv/admin-eur-status.ts).
  type EurRateType {
    rate_type  : String(4);
    ready      : Integer; // reports
    incomplete : Integer; // with lines without a rate
    failed     : Integer; // EUR held back after a check
  }

  type EurReport {
    report    : String(20);
    rate_type : String(4);
    state     : String(10);
    reason    : String(200);
  }

  type EurMissingRate {
    rate_type   : String(4);
    currency    : String(5);
    reason      : String(20);
    first_month : String(7); // of the rate date
    last_month  : String(7);
    first_rate  : Date;      // where the first rate is later than the date asked for
    reports     : many String(20);
    companies   : many String(4);
    lines       : Integer;
  }

  type EurOverview {
    rate_type  : String(4); // the type in use
    rate_types : many EurRateType;
    reports    : many EurReport;
    missing    : many EurMissingRate;
  }

  function eurStatus() returns EurOverview;

  // Every setting there is, with its stored value or else the default, and the default.
  function list() returns many Setting;

  // Sets one setting. `value` is JSON text, for example `5` or `["PO","SCHEDULING_AGREEMENT"]`. A value the measure
  // would refuse is refused here (400); a value equal to the one in force changes and records nothing.
  action set(name : String(60), value : String(800));

  // Puts the default back.
  action reset(name : String(60));
}
