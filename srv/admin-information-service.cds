// The Information page (plan step 7.7): how things are counted. Read only, for every role. Nothing here
// is company data: definitions come from the measure sheets, and "data as of" is the time of the live load.
@path    : 'information'
@requires: 'DASH_Viewer'
@impl    : './admin-information-service.ts'
service InformationService {
  type MeasureInfo {
    measure      : String(20);    // the id of the published measure, empty when the measure has no published data yet
    sheet        : String(40);    // docs/measures/<sheet>.md
    title        : String(120);
    status       : String(500);   // how far the sheet says the measure has been proved, e.g. "not reconciled to SAP"
    definition   : String(5000);
    tooltip      : String(600);
    live_version : Integer;       // the version now on screen, empty when none is published
    live_since   : Timestamp;     // when that version went live
    loaded_at    : Timestamp;     // when the data in it was loaded: the "data as of" time
  }

  type CurrencyPolicy {
    eur_view_on : Boolean;
    in_force    : String(800);
    planned     : String(1200);
  }

  // One row per measure sheet, in sheet order, with the live version and its load time.
  function measures() returns many MeasureInfo;

  // What the app does with currencies today, and what is planned.
  function currencyPolicy() returns CurrencyPolicy;
}
