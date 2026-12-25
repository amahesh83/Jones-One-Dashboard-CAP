// Committed in group currency EUR (decision 37): where its figures are read and the columns of its lines.
import { text } from '../../api.js';
import { eurAmountColumns, useEurRead } from '../../eur-figures.jsx';

const SERVICE = 'odata/v4/committed/';

// Read in company currency too: Group EUR can be chosen only when the server has it.
export function useEurSummary(view, period, reload) {
  const dates = period && !period.invalid ? `,date_from=${period.from},date_to=${period.to}` : '';
  const url = period?.invalid ? null : `${SERVICE}summary(companies=${text(view.companies)}${dates},currency_view='EUR')`;
  return useEurRead(url, reload);
}

export function eurColumns(preferences) {
  return [
    { key: 'company_code', label: 'Company' },
    { key: 'document_date', label: 'PO document date' },
    { key: 'document_key', label: 'Document key' },
    { key: 'line_key', label: 'Line key' },
    { key: 'category', label: 'Category' },
    ...eurAmountColumns(preferences, 'document_date'),
  ];
}
