// Worked examples for the Information page (plan step 7.7). Every figure comes from a parity fixture
// (parity/invoiced), and test/admin-information.test.js runs the real Invoiced calculation over that fixture and
// compares, so an example can never say something the measure does not. The people and companies are invented.
//
// Each example is data, not prose with numbers in it: the lines are the invoice rows, the results are the totals.
export interface ExampleLine { document: string; date: string; what: string; origin: string; amount: string; currency: string }
export interface ExampleResult { label: string; basis: string; origin: string; currency: string; total: string }
export interface WorkedExample {
  id: string; measure: string; title: string; intro: string; company: string;
  lines: ExampleLine[]; results: ExampleResult[]; note: string;
}

// Source rows (parity/invoiced/input/ledger.csv), company S001, in the invoice's own currency (BHD).
const lines = (only?: string[]): ExampleLine[] => [
  { document: '1', date: '2026-01-01', what: 'Invoice', origin: 'PO', amount: '100.125', currency: 'BHD' },
  { document: '2', date: '2026-01-02', what: 'Invoice', origin: 'NON_PO', amount: '50.000', currency: 'BHD' },
  { document: '3', date: '2026-01-03', what: 'Credit memo', origin: 'PO', amount: '-20.125', currency: 'BHD' },
  { document: '4', date: '2026-01-04', what: 'Reversal of invoice 2', origin: 'NON_PO', amount: '-50.000', currency: 'BHD' },
].filter((line) => !only || only.includes(line.date));

export const WORKED_EXAMPLES: WorkedExample[] = [
  {
    id: 'invoiced-credit-and-reversal', measure: 'invoiced', company: 'S001',
    title: 'Invoiced: a credit memo and a reversal are netted',
    intro: 'Company S001 has four invoice lines in January 2026. Credit memos and reversals count as negative amounts.',
    lines: lines(),
    results: [
      { label: 'Invoiced, purchase order based', basis: 'DOCUMENT', origin: 'PO', currency: 'BHD', total: '80.000' },
      { label: 'Invoiced, not purchase order based', basis: 'DOCUMENT', origin: 'NON_PO', currency: 'BHD', total: '0.000' },
      { label: 'Invoiced, purchase order based', basis: 'LOCAL', origin: 'PO', currency: 'JPY', total: '800' },
      { label: 'Invoiced, not purchase order based', basis: 'LOCAL', origin: 'NON_PO', currency: 'JPY', total: '0' },
    ],
    note: 'Purchase order based: 100.125 - 20.125 = 80.000. Not purchase order based: 50.000 - 50.000 = 0.000, because the ' +
      'reversal cancels the invoice. Spend is the two added together within the same currency: 80.000 BHD in the ' +
      'document currency, and 800 JPY in the company currency. The two currencies are never added to each other.',
  },
  {
    id: 'invoiced-date-range', measure: 'invoiced', company: 'S001',
    title: 'Invoiced: a date range is inclusive, and can show only a reversal',
    intro: 'The same company, looking only at 4 January 2026. Both ends of a date range count.',
    lines: lines(['2026-01-04']),
    results: [
      { label: 'Invoiced, not purchase order based', basis: 'DOCUMENT', origin: 'NON_PO', currency: 'BHD', total: '-50.000' },
      { label: 'Invoiced, not purchase order based', basis: 'LOCAL', origin: 'NON_PO', currency: 'JPY', total: '-500' },
    ],
    note: 'The reversal was posted on 4 January and the invoice it cancels on 2 January, so a range that holds only the ' +
      'reversal shows a negative figure. Choose a range that holds both to see the netted result.',
  },
];
