using { EurFigures } from './eur-types';

// Home month table (UXF-02): one company's Invoiced months in group currency EUR beside the same months in the
// company's books (local) currency, read from the published Invoiced data at one version (srv/invoiced.ts and
// srv/invoiced-eur.ts). Nothing is converted or added in the browser, and EUR is never silently replaced by books
// currency: a version without ready EUR, another rate type, an unpublished measure or a stale version refuses with
// the same status as the other reports.
@path    : 'home-series'
@requires: 'DASH_Viewer'
@impl    : './home-series-service.ts'
service HomeSeriesService {
  // One calendar month in both currencies for the same company, dates and population.
  // `books` is exact decimal text in `books_currency`; `eur` is exact decimal text in EUR, absent (`null`) when no
  // line of the month has a rate (`eur_state` is then `none`). A month is absent from `months` only when neither
  // series has rows for it; an existing month without a row on one side has that side `null` with 0 lines.
  type PairedMonth {
    month        : String(7); // YYYY-MM
    date_from    : Date;
    date_to      : Date;
    company_code : String(4);
    books        : String;
    books_lines  : Integer;
    eur          : String;
    eur_lines    : Integer;
    eur_state    : String(10); // ready, incomplete or none
    eur_lines_without_rate : Integer;
  }

  // `books_currency` is the company's local currency from T001 of the published load. `distinct_books_column` is
  // false when it is EUR: then each month's `books` equals its `eur`, and the screen adds no second column.
  // `eur` is the EUR figures block of the monthly answer (state, gaps, rates used, totals, one company).
  type InvoicedPair {
    company_code          : String(4);
    version               : Integer;
    books_currency        : String(3);
    distinct_books_column : Boolean;
    rate_type             : String(4);
    date_rule             : String;
    readiness             : String; // ready, partial, no-data or wrong-period
    covered_from          : Date;
    covered_to            : Date;
    months                : many PairedMonth;
    eur                   : EurFigures;
  }

  // One company and the version on screen. `expected_version` is required; another live version is 409.
  // `expected_rate_type` is the EUR rate type the caller shows; another one is 409.
  // `date_from` and `date_to` are both given or both left out, as on invoiced/monthly.
  function invoicedPair(
    company : String, expected_version : Integer, date_from : Date, date_to : Date, expected_rate_type : String
  ) returns InvoicedPair;
}
