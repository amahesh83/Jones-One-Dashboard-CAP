using { CurrencyTotal } from './currency-totals';
using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

// Every read is limited to the caller's companies (srv/scope.ts) and to the live version.
// Nothing published is `424 SourceNotPublished`, never an empty or zero answer.
@path    : 'invoiced'
@requires: 'DASH_Viewer'
@impl    : './invoiced-service.ts'
service InvoicedService {
  @readonly entity Lines as projection on mart.InvoiceLines;
  // The same lines in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity LinesEur as projection on mart.InvoiceLinesEur;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    origin       : String(6); // PO or NON_PO
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
    // In EUR only (srv/eur-types.cds).
    state        : String(10);
    lines_without_rate : Integer;
  }

  // The first and last dated record a company holds in the live version (AUD-47).
  type CompanyDates {
    company_code : String(4);
    covered_from : Date;
    covered_to   : Date;
  }

  // The migration entries among the lines of the totals (srv/migration-entries.ts): only companies that have any.
  type MigrationEntry {
    company_code       : String(4);
    basis              : String(8); // DOCUMENT or LOCAL currency; EUR in EUR
    currency           : String(3);
    lines              : Integer;
    total              : String;    // exact decimal text; in EUR absent when none has a rate
    lines_without_rate : Integer;   // in EUR only
  }

  type Summary {
    readiness     : String; // ready, partial, no-data or wrong-period
    version       : Integer;
    covered_from  : Date;
    covered_to    : Date;
    company_dates : many CompanyDates; // the same two, per company shown
    not_published : many String; // chosen companies the live version does not hold
    // When none of the chosen companies is held, the 424 names them instead: error['@jod.no_activity'].
    no_activity   : many String; // of not_published: the load read them and found no invoices (not checked against SAP)
    totals        : many Total;
    currency_totals : many CurrencyTotal; // over the chosen companies
    eur           : EurFigures; // in EUR only
    migration_entries : many MigrationEntry;
  }

  type HeadlineTotal {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
    state        : String(10); // in EUR only
    lines_without_rate : Integer;
  }

  type HeadlineNote {
    company_code : String(4);
    basis        : String(8);
    currency     : String(3);
    origin       : String(6); // the unknown origin value, never an invented bucket
    lines        : Integer;
  }

  type Headline {
    readiness     : String; // ready, partial, no-data or wrong-period
    version       : Integer;
    covered_from  : Date;
    covered_to    : Date;
    company_dates : many CompanyDates; // the same two, per company shown
    not_published : many String; // chosen companies the live version does not hold
    no_activity   : many String; // of not_published: the load read them and found no invoices (not checked against SAP)
    totals        : many HeadlineTotal;
    currency_totals : many CurrencyTotal; // over the chosen companies
    notes         : many HeadlineNote; // unknown-origin rows left uncounted, never summed
    eur           : EurFigures; // in EUR only
    migration_entries : many MigrationEntry;
  }

  // Calendar months by posting date. A row's Invoiced rows are those of its company posted from `date_from` to
  // `date_to` in its currency (`currency_document` for DOCUMENT, `currency_local` for LOCAL): all three are needed.
  // Lines of unknown origin match that filter too, but are only counted in `notes`, not in `total`.
  type MonthTotal {
    month        : String(7); // YYYY-MM
    date_from    : Date;
    date_to      : Date;
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
    state        : String(10); // in EUR only
    lines_without_rate : Integer;
  }

  type MonthNote {
    month        : String(7);
    company_code : String(4);
    basis        : String(8);
    currency     : String(3);
    origin       : String(6);
    lines        : Integer;
  }

  // One month over the chosen companies, within one basis and currency.
  type MonthSum {
    month    : String(7);
    basis    : String(8);
    currency : String(3);
    total    : String;
    lines    : Integer;
  }

  type Monthly {
    readiness     : String; // ready, partial, no-data or wrong-period
    version       : Integer;
    covered_from  : Date;
    covered_to    : Date;
    company_dates : many CompanyDates;
    not_published : many String;
    no_activity   : many String;
    months        : many MonthTotal; // a month with no rows for a company and currency is absent, not zero
    month_totals  : many MonthSum;   // each month over the chosen companies
    notes         : many MonthNote;
    eur           : EurFigures; // in EUR only
    migration_entries : many MigrationEntry;
  }

  type SupplierBucket {
    bucket : String(24);
    amount : String; // in EUR: absent when the class has lines and none has a rate
    lines_without_rate : Integer; // in EUR only
  }

  type SupplierGroup {
    company_code : String(4);
    basis        : String(8);
    currency     : String(3);
    invoiced     : String;
    state        : String(10); // in EUR only
    lines_without_rate : Integer;
    buckets      : many SupplierBucket;
  }

  type SupplierSpend {
    version       : Integer;
    not_published : many String;
    no_activity   : many String;
    groups        : many SupplierGroup;
    eur           : EurFigures; // in EUR only
  }

  // `currency_view` EUR gives group currency EUR at the administrator's rate type; left out, company and document
  // currency as before. `expected_rate_type` is the type on screen: another one is 409.
  function summary(
    companies : String, date_from : Date, date_to : Date, currency_view : String, expected_rate_type : String
  ) returns Summary;
  // One row per company, basis and currency: PO and non-PO summed on the server in exact decimals.
  function headline(
    companies : String, date_from : Date, date_to : Date, currency_view : String, expected_rate_type : String
  ) returns Headline;
  // One row per calendar month, company, basis and currency; currencies are never added together.
  function monthly(
    companies : String, date_from : Date, date_to : Date, expected_version : Integer, currency_view : String,
    expected_rate_type : String
  ) returns Monthly;
  function supplierSpend(
    companies : String, date_from : Date, date_to : Date, expected_version : Integer, currency_view : String,
    expected_rate_type : String
  ) returns SupplierSpend;

  // CSV or XLSX of the rows (srv/export.ts). `expected_version` is the version on screen; another one is 409.
  function exportLines(
    companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer
  ) returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The same file in EUR. `expected_rate_type` is the type on screen; another one is 409.
  function exportLinesEur(
    companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer,
    expected_rate_type : String
  ) returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

// What the export of these rows says and holds; the rules are in srv/export.ts.
annotate InvoicedService.Lines with @(
  jod.export.measure   : 'invoiced',
  jod.export.view      : 'Invoiced rows',
  jod.export.definition: 'Signed, net of tax, credits and reversals netted, by posting date. No total across currencies.',
  jod.export.file      : 'invoiced',
  jod.export.date      : 'posting_date',
  jod.export.order     : ['company_code', 'posting_date', 'document_key', 'line_key'],
  jod.export.columns   : ['company_code', 'posting_date', 'document_key', 'line_key', 'origin', 'event_kind',
    'net_document', 'currency_document', 'net_local', 'currency_local', 'reversal_document', 'reversal_line']
) {
  net_document @jod.currency: 'currency_document';
  net_local    @jod.currency: 'currency_local';
};

annotate InvoicedService.LinesEur with @(
  jod.export.measure   : 'invoiced',
  jod.export.view      : 'Invoiced rows in EUR',
  jod.export.definition: 'Signed, net of tax, credits and reversals netted, by posting date, converted to EUR. A line without a rate has no EUR amount.',
  jod.export.date_rule : 'translation date; the posting date where a line has none (column eur_date_source)',
  jod.export.file      : 'invoiced-eur',
  jod.export.date      : 'posting_date',
  jod.export.order     : ['company_code', 'posting_date', 'document_key', 'line_key'],
  jod.export.columns   : ['company_code', 'posting_date', 'document_key', 'line_key', 'origin', 'event_kind',
    'amount_eur', 'currency', 'eur_status', 'original_amount', 'original_currency', 'rate_type', 'eur_date',
    'eur_date_source',
    'rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from', 'rate_factor_to']
) {
  rate             @jod.number: true;
  rate_factor_from @jod.number: true;
  rate_factor_to   @jod.number: true;
  amount_eur      @jod.currency: 'currency';
  original_amount @jod.currency: 'original_currency';
}
