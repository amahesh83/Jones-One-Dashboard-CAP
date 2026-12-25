// One way to write an amount on the new Home, in the user's number format. It never changes the value.
import { formatMoneyResult } from '../compare-model.js';

export function moneyText(row, preferences, display, currencyDisplay = 'iso-before') {
  const result = formatMoneyResult(row.total, { currency: row.currency, preferences, display, currencyDisplay });
  return result.ok ? result.text : '—';
}
