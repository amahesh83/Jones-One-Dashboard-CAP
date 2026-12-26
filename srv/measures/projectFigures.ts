// What the project report works out from stored amounts, for the screen's service and for the build alike.
import { compareDecimal, parseDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

const ZERO = parseDecimal('0');

/** Margin over revenue in percent, one decimal, half away from zero; empty when revenue is zero or less. */
export function marginPercent(margin: Decimal, revenue: Decimal): string | null {
  if (compareDecimal(revenue, ZERO) <= 0) return null;
  const scale = Math.max(margin.scale, revenue.scale);
  const [m, r] = [margin, revenue].map((value) => value.coefficient * 10n ** BigInt(scale - value.scale));
  const tenths = (2000n * m! + (m! < 0n ? -r! : r!)) / (2n * r!);
  return toFixedDecimal({ coefficient: tenths, scale: 1 }, 1);
}

/** A project number as SAP shows it, for the one length whose coding mask is known; any other is shown as stored. */
export const projectNumber = (stored: string | null): string | null =>
  stored && /^[A-Z]{2}\d{6}0000$/.test(stored) ? `${stored.slice(0, 4)}.${stored.slice(4, 8)}` : stored;
