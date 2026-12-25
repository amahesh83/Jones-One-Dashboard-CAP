// What an answer in group currency EUR says about its figures (decisions 37 and 38), the same for every report.
// `state` is `ready` (every line converted), `incomplete` (some lines have no rate) or `none` (no line has one).
// `total` is the converted part, a total only with `ready`; it is absent with `none` and where there are no lines.
type EurCompany {
  company_code       : String(4);
  state              : String(10);
  total              : String; // exact decimal text in EUR
  lines              : Integer;
  lines_without_rate : Integer;
}

type EurMonth {
  month              : String(7); // YYYY-MM
  state              : String(10);
  total              : String;
  lines              : Integer;
  lines_without_rate : Integer;
}

type EurNotConverted {
  company_code : String(4); // empty: over all chosen companies
  currency     : String(3);
  amount       : String; // exact decimal text in its own currency
  lines        : Integer;
  reason       : String(20);
}

type EurUsedType {
  rate_type  : String(4); // the type really used where it is not the one set
  currencies : many String(3);
}

type EurFigures {
  rate_type          : String(4);
  date_rule          : String;
  // The figure over the chosen companies.
  state              : String(10);
  total              : String;
  lines              : Integer;
  lines_without_rate : Integer;
  posting_date_lines : Integer; // lines without a translation date, converted at the posting date
  oldest_rate        : Date;    // the earliest valid-from date of the rates used
  used_types         : many EurUsedType;
  from_eur           : many String(3); // currencies converted with a rate from EUR
  companies          : many EurCompany;
  months             : many EurMonth; // in a monthly answer: over the chosen companies
  not_converted      : many EurNotConverted;
}
