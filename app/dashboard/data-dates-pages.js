// Which measures each report page dates (AUD-08), keyed by the page's registered
// id. A test compares the keys with the registry, so no report is left out.
export const PAGE_MEASURES = {
  invoiced: ['invoiced'],
  'invoiced-by-company': ['invoiced'],
  'supplier-classes': ['invoiced'],
  paid: ['paid'],
  committed: ['committed'],
  received: ['received'],
  people: ['people'],
  'invoice-timing': ['invoice-timing'],
  'payables-ageing': ['payables-ageing'],
  'recoverable-money': ['recoverable-money'],
  intercompany: ['intercompany'],
  'commitment-ageing': ['commitment-ageing'],
  'open-commitment': ['open-commitment'],
  'po-counts': ['po-counts'],
  'supplier-po-counts': ['po-counts'],
  'po-overview': ['po-counts', 'open-commitment', 'commitment-ageing', 'lifecycle'],
  'down-payment-summary': ['down-payment-chains'],
  'dpc-chain-list': ['down-payment-chains'],
  'fiscal-trend': ['fiscal-periods'],
  allocation: ['allocation'],
  'project-costs': ['project-costs'],
};

// Home is not a report; these are the measures its figures come from.
export const HOME_MEASURES = ['invoiced', 'paid', 'committed', 'open-commitment', 'fiscal-periods', 'po-counts'];

// Compare reads the same overview figures as Home.
export const COMPARE_MEASURES = HOME_MEASURES;

// The measures each area page reads its figures from, keyed by the area's id.
export const AREA_MEASURES = {
  procurement: ['committed', 'open-commitment', 'po-counts', 'commitment-ageing'],
  payables: ['invoiced', 'paid', 'fiscal-periods', 'payables-ageing', 'invoice-timing', 'incomplete-origin'],
  projects: ['down-payment-chains'],
  suppliers: ['invoiced', 'po-counts'],
  'group-finance': ['invoiced', 'fiscal-periods', 'allocation'],
};
