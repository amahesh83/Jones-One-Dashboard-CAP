// Home paired Invoiced monthly series (UXF-02). Reads the existing published Invoiced computation twice - once in
// books (LOCAL) currency through srv/invoiced.ts and once in Group EUR through srv/invoiced-eur.ts - for one company,
// one date range and one version, and returns the two month series side by side. There is no conversion, fallback or
// second calculation here: the EUR helper applies the administrator's rate type, eurState and the version checks.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { monthDays, invoicedEurMonthly } from './invoiced-eur.ts';
import { summariseMonthly } from './invoiced.ts';
import { chosenCompanies, companyCurrencies, refuse } from './scope.ts';
import { checkDates, checkVersion, liveVersion } from './summary.ts';

const STALE = 'The data has changed since this view was loaded; refresh to continue';

function pairedReadiness(local: string, eur: string, monthCount: number): string {
  if (local === eur) return local;
  if (local === 'wrong-period' || eur === 'wrong-period') return 'wrong-period';
  if (local === 'partial' || eur === 'partial') return 'partial';
  return monthCount ? 'ready' : 'no-data';
}

async function invoicedPair(db: any, user_id: string, data: Record<string, unknown>) {
  const { company, date_from, date_to, expected_version, expected_rate_type } = data;
  // One company, named by code; 'all' and lists are not this endpoint's scope.
  if (typeof company !== 'string' || !company || company === 'all' || company.includes(',')) {
    refuse(400, 'Choose one company: company=<code>');
  }
  if (!Number.isInteger(expected_version) || Number(expected_version) < 1) {
    refuse(400, 'expected_version is required: the version shown on screen');
  }
  checkDates(date_from as string | undefined, date_to as string | undefined);
  const chosen = await chosenCompanies(db, user_id, company);
  if (chosen.length !== 1) refuse(400, 'Choose one company: company=<code>');
  const code = chosen[0];
  // Unpublished (424) and stale (409) are refused before any series is read.
  const live = await liveVersion(db, [code]);
  checkVersion(live, expected_version);
  // EUR first: when EUR is unavailable, held back or at another rate type, no books answer is returned either.
  const eurAnswer = await invoicedEurMonthly(db, [code], {
    date_from, date_to, expected_rate_type,
  });
  const localAnswer = await summariseMonthly(db, [code], date_from as string | undefined, date_to as string | undefined);
  // Both halves must come from the version that was asked for; a publish between them is refused, never mixed.
  if (eurAnswer.version !== live.version || localAnswer.version !== live.version) refuse(409, STALE, 'VersionChanged');

  const currencies = await companyCurrencies(db, live.load_id);
  const localRows = localAnswer.months.filter((row: any) => row.basis === 'LOCAL' && row.company_code === code);
  const booksCurrency = currencies.get(code) ?? localRows[0]?.currency;
  if (!booksCurrency) {
    refuse(424, 'The company currency is not available for this company', 'BooksCurrencyUnavailable');
  }

  const booksByMonth = new Map<string, any>();
  for (const row of localRows) {
    if (row.currency === booksCurrency) booksByMonth.set(row.month, row);
  }
  const eurByMonth = new Map<string, any>();
  for (const row of eurAnswer.months) {
    if (row.basis === 'EUR' && row.currency === 'EUR' && row.company_code === code) eurByMonth.set(row.month, row);
  }
  const months = [...new Set([...booksByMonth.keys(), ...eurByMonth.keys()])].sort().map((month) => {
    const books = booksByMonth.get(month);
    const eur = eurByMonth.get(month);
    const dates = books ?? eur ?? monthDays(month, date_from as string | undefined, date_to as string | undefined);
    return {
      month,
      date_from: dates.date_from,
      date_to: dates.date_to,
      company_code: code,
      books: books ? books.total : null,
      books_lines: books ? books.lines : 0,
      eur: eur ? eur.total ?? null : null,
      eur_lines: eur ? eur.lines : 0,
      eur_state: eur ? eur.state : 'none',
      eur_lines_without_rate: eur ? eur.lines_without_rate : 0,
    };
  });

  await recordQuery(db, user_id, 'HomeSeriesService.invoicedPair', JSON.stringify(data));
  return {
    company_code: code,
    version: live.version,
    books_currency: booksCurrency,
    distinct_books_column: booksCurrency !== 'EUR',
    rate_type: eurAnswer.eur.rate_type,
    date_rule: eurAnswer.eur.date_rule,
    readiness: pairedReadiness(localAnswer.readiness, eurAnswer.readiness, months.length),
    covered_from: localAnswer.covered_from ?? null,
    covered_to: localAnswer.covered_to ?? null,
    months,
    eur: eurAnswer.eur,
  };
}

export default class HomeSeriesService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('invoicedPair', async (req: any) =>
      invoicedPair((cds as any).db, req.user.id, req.data));
    return super.init();
  }
}
