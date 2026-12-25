// The words of the group partner list panel.
import { datedText } from '../../date-format.js';
import { counted, lastChanged } from './csv-list.js';

export const SIDES = { SUPPLIER: 'Supplier', CUSTOMER: 'Customer' };
export const STATES = { PROPOSED: 'Proposed', CONFIRMED: 'Confirmed', OUTSIDE: 'Outside the group' };

export function partnerSummary(rows) {
  if (!rows.length) return 'No list yet. The report then goes by the SAP signs alone. Upload a list before a load.';
  const of = (state) => rows.filter((row) => row.state === state).length;
  return `${counted(rows.length, 'number')}: ${of('CONFIRMED')} confirmed, ${of('PROPOSED')} proposed, `
    + `${of('OUTSIDE')} outside the group.${lastChanged(rows, datedText)}`;
}
