// The age bands of the chosen companies in one answer (Home page step H2): per company, basis, currency and band, and
// summed over the companies, with the key date and the lines the look-back window left out. The database adds the
// stored bands; currencies are never combined. In EUR (decisions 37 and 38) it adds the converted lines instead.
import cds from '@sap/cds';
import { eurCell, eurFigures, eurGroups, type EurRow } from './eur-figures.ts';
import { checkRateType, eurAsked, eurState, rateType } from './eur-read.ts';
import { formatAmount } from './invoiced.ts';
import { AGEING_SETTINGS } from '../load/run-now.ts';
import { ageingBandNames } from './measures/commitmentAgeing.ts';
import { checkVersion, liveVersion, money, type Live } from './summary.ts';

const GROUPS = 'jod.mart.CommitmentAgeingGroups';
const BANDS = ageingBandNames(AGEING_SETTINGS.bucket_upper_days);
type Key = 'company_code' | 'basis' | 'currency' | 'bucket';

const bandOrder = (row: { company_code?: string; basis?: string; currency?: string; bucket?: string }) =>
  `${row.company_code ?? ''} ${row.basis ?? ''} ${row.currency ?? ''} ${BANDS.indexOf(row.bucket ?? '')}`;
const sorted = <T extends object>(rows: T[]) => rows.sort((a, b) => bandOrder(a).localeCompare(bandOrder(b)));

async function inCompanyCurrency(db: any, live: Live) {
  const { SELECT } = (cds as any).ql;
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  const sums = async (keys: Key[]) => sorted((await db.run(SELECT.from(GROUPS)
    .where({ version: live.version, company_code: { in: live.published } })
    .columns(...keys, { func: 'sum', args: [{ ref: ['open_commitment'] }], as: 'total', cast: money },
      { func: 'sum', args: [{ ref: ['lines'] }], as: 'held' })
    .groupBy(...keys)))
    .map(({ total, held, ...row }: any) => ({
      ...row, total: formatAmount(String(total), row.currency, decimals), lines: Number(held),
    })));
  const totals = await sums(['company_code', 'basis', 'currency']);
  const currency_totals = await sums(['basis', 'currency']);
  // A published company with no line in the age bands has nothing open in them: zero, in its own currency.
  const held = new Set(totals.map((row: any) => row.company_code));
  const empty = live.published.filter((company) => !held.has(company));
  if (empty.length) {
    const own = await db.run(SELECT.from('jod.raw.T001').columns('BUKRS', 'WAERS')
      .where({ load_id: live.load_id, BUKRS: { in: empty } }));
    for (const { BUKRS, WAERS } of own) {
      const zero = { basis: 'LOCAL', currency: WAERS, total: formatAmount('0', WAERS, decimals), lines: 0 };
      totals.push({ company_code: BUKRS, ...zero });
      if (!currency_totals.some((row: any) => row.basis === zero.basis && row.currency === WAERS)) currency_totals.push({ ...zero });
    }
  }
  return {
    bands: await sums(['company_code', 'basis', 'currency', 'bucket']),
    totals: sorted(totals),
    band_totals: await sums(['basis', 'currency', 'bucket']),
    currency_totals: sorted(currency_totals),
  };
}

async function inEur(db: any, live: Live, expected: unknown) {
  const rate_type = await rateType(db);
  checkRateType(expected, rate_type);
  await eurState(db, 'commitment-ageing', live.version, rate_type);
  const { rows, note } = await eurFigures(db, {
    view: 'jod.mart.CommitmentAgeingLinesEur', measure: 'commitment-ageing', load_id: live.load_id, rate_type,
    where: { version: live.version, company_code: { in: live.published } }, by: ['bucket'],
  });
  const eur = { basis: 'EUR', currency: 'EUR' };
  const cells = (keys: ('company_code' | 'bucket')[]) => {
    const key = (row: EurRow) => keys.map((name) => row[name] as string).join('\0');
    return sorted([...eurGroups(rows, key).values()].map((group) => ({
      ...Object.fromEntries(keys.map((name) => [name, group[0][name]])), ...eur, ...eurCell(group),
    })));
  };
  // A published company with no line in the age bands has nothing to convert: its figure is zero, not missing.
  const held = eurGroups(rows, (row) => row.company_code);
  const nothing = { state: 'ready', total: '0.00', lines: 0, lines_without_rate: 0 } as const;
  const companies = [...live.published].sort().map((company_code) => {
    const group = held.get(company_code);
    return { company_code, ...(group ? eurCell(group) : nothing) };
  });
  const whole = rows.length ? eurCell(rows) : nothing;
  return {
    bands: cells(['company_code', 'bucket']),
    totals: companies.map((company) => ({ ...eur, ...company })),
    band_totals: cells(['bucket']),
    currency_totals: [{ ...eur, ...whole }],
    eur: { ...note, date_rule: 'rate at key date', ...whole, companies },
  };
}

export async function summariseAgeing(db: any, companies: string[], data: any) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, companies, 'commitment-ageing');
  checkVersion(live, data.expected_version);
  const coverage = await db.run(SELECT.from('jod.mart.CommitmentAgeingCoverage')
    .columns('company_code', 'business_date', 'included_lines', 'lines_outside_window', 'lines_truncated')
    .where({ version: live.version, company_code: { in: live.published } }).orderBy('company_code'));
  const figures = eurAsked(data.currency_view) ? await inEur(db, live, data.expected_rate_type)
    : await inCompanyCurrency(db, live);
  return {
    version: live.version, not_published: live.missing, key_date: coverage[0]?.business_date ?? null,
    readiness: figures.totals.length ? 'ready' : 'no-data',
    coverage: coverage.map(({ business_date: _, ...row }: any) => row),
    ...figures,
  };
}
