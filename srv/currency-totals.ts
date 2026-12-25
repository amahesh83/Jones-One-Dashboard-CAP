// One sum for each basis and currency over the chosen companies (Home H3), added from the company figures in exact
// decimals. Currencies and bases are never added together. A figure that names a month is added within its month.
import { addDecimal, parseDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';

interface Figure { basis: string; currency: string; total: string; lines: number; month?: string }

export function currencyTotals(figures: Figure[]) {
  const sums = new Map<string, { of: Figure; amount: Decimal; scale: number; lines: number }>();
  for (const figure of figures) {
    const key = [figure.month ?? '', figure.basis, figure.currency].join('\0');
    const amount = parseDecimal(figure.total);
    const sum = sums.get(key);
    if (!sum) sums.set(key, { of: figure, amount, scale: amount.scale, lines: Number(figure.lines) });
    else {
      sum.amount = addDecimal(sum.amount, amount);
      sum.scale = Math.max(sum.scale, amount.scale);
      sum.lines += Number(figure.lines);
    }
  }
  return [...sums].sort(([a], [b]) => a.localeCompare(b)).map(([, { of, amount, scale, lines }]) => ({
    ...(of.month ? { month: of.month } : {}), basis: of.basis, currency: of.currency,
    total: toFixedDecimal(amount, scale), lines,
  }));
}

interface Overall { state: string; total: string | null; lines: number; lines_without_rate: number; companies: unknown[] }

/** The same list in group currency EUR: the figure over the chosen companies, when any of them has one. */
export const eurTotals = ({ state, total, lines, lines_without_rate, companies }: Overall) => companies.length
  ? [{ basis: 'EUR', currency: 'EUR', state, total, lines, lines_without_rate }] : [];
