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
    source       : String(20);    // where that load's rows came from: "synthetic" is practice data, else e.g. "qas-extract"
  }

  type CurrencyPolicy {
    eur_view_on : Boolean;
    in_force    : String(800);
    planned     : String(1200);
  }

  type ExampleLine {
    document : String(20);
    date     : String(10);
    what     : String(40);
    origin   : String(6);
    amount   : String(30);    // exact decimal text
    currency : String(3);
  }

  type ExampleResult {
    label    : String(80);
    basis    : String(8);     // DOCUMENT (the invoice's currency) or LOCAL (the company's currency)
    origin   : String(6);
    currency : String(3);
    total    : String(30);    // exact decimal text
  }

  type WorkedExample {
    id      : String(60);
    measure : String(20);
    title   : String(120);
    intro   : String(300);
    company : String(4);
    lines   : many ExampleLine;
    results : many ExampleResult;
    note    : String(600);
  }

  // One row per measure sheet, in sheet order, with the live version and its load time.
  function measures() returns many MeasureInfo;

  // Worked examples with invented companies, every figure checked against a parity fixture.
  function examples() returns many WorkedExample;

  // What the app does with currencies today, and what is planned.
  function currencyPolicy() returns CurrencyPolicy;

  // The four facts that date one measure's figures (AUD-08). Unlike the rest of this service it is about the
  // caller's own companies: the dates are those of their rows only.
  type MeasureDating {
    measure        : String(20);
    version        : Integer;
    date_basis     : String(60);    // which date the figures go by, e.g. "posting date"
    effective_date : String(10);    // the as-of day of a snapshot measure, else empty
    covered_from   : String(10);    // YYYY-MM-DD, or YYYY-MM for payment months and fiscal periods; empty for a snapshot
    covered_to     : String(10);
    published_at   : Timestamp;     // when this version went live
    loaded_at      : Timestamp;     // when its data was loaded
    source         : String(20);    // where the load's rows came from: "synthetic" is practice data
  }
  type Dating {
    mixed_loads : Boolean;          // the listed measures do not all come from one load
    measures    : many MeasureDating;
  }
  function dating(companies : String) returns Dating;
}
