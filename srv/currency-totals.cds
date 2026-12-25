// One sum for each basis and currency over the chosen companies (Home H3). Currencies and bases are never added
// together.
type CurrencyTotal {
  basis    : String(8); // DOCUMENT or LOCAL currency; EUR in EUR
  currency : String(3);
  total    : String; // exact decimal text; in EUR absent when no line has a rate
  lines    : Integer;
  // In EUR only.
  state              : String(10);
  lines_without_rate : Integer;
}
