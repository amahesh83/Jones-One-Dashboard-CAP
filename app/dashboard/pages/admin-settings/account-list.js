// The words of the intercompany account list panel.
import { datedText } from '../../date-format.js';
import { counted, lastChanged } from './csv-list.js';

export { MOST_BYTES, fileRows as fileAccounts, refusedWords, replacedWords } from './csv-list.js';

export const NATURES = {
  GOODS_SERVICES: 'Goods and services', DIVIDEND: 'Dividend', LOAN: 'Loan', OTHER: 'Other', CLEARING: 'Clearing',
};
export const DIRECTIONS = { PAYABLE: 'Payable', RECEIVABLE: 'Receivable' };
export const STATES = { PROPOSED: 'Proposed', CONFIRMED: 'Confirmed' };

export function listSummary(rows) {
  if (!rows.length) return 'No list yet. Upload it before the report is first built.';
  const confirmed = rows.filter((row) => row.state === 'CONFIRMED').length;
  return `${counted(rows.length, 'account')}: ${confirmed} confirmed, ${rows.length - confirmed} proposed.${lastChanged(rows, datedText)}`;
}
