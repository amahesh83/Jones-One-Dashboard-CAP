namespace jod.core;

entity FiscalPeriodCalendar {
  key load_id : String(36);
  key company_code : String(4);
  key fiscal_year : String(4);
  key fiscal_period : Integer;
      fiscal_year_variant : String(12) not null;
      start_date : Date;
      end_date : Date;
      special : Boolean not null;
}

entity FiscalPeriodTotals {
  key load_id : String(36);
  key company_code : String(4);
  key fiscal_year : String(4);
  key fiscal_period : Integer;
  key basis : String(8);
  key currency : String(3);
  key origin : String(6);
      total : Decimal(28, 6) not null;
      lines : Integer not null;
}

// Group currency EUR (decision 37): the EUR of the Invoiced lines added up per period, once for each rate type.
entity FiscalPeriodTotalsEur {
  key load_id : String(36);
  key company_code : String(4);
  key fiscal_year : String(4);
  key fiscal_period : Integer;
  key rate_type : String(4);
  key origin : String(6);
      amount : Decimal(28, 6); // the converted part; null when no line of the period has a rate
      lines : Integer not null;
      lines_without_rate : Integer not null;
}
