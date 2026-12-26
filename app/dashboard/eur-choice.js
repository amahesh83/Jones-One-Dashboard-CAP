// The one Group EUR choice of the app (decision 37): it stays from page to page in this browser tab, and is part of
// the address of a page that shows EUR or has no amounts. A report without amounts keeps the choice on and says
// 'No amounts in this report' (eur-view.js); pages not listed here keep their own currencies and say so.
export const EUR_PAGES = Object.freeze([
  'invoiced', 'committed', 'people', 'po-overview', 'paid', 'payables-ageing', 'received', 'intercompany',
  'allocation', 'open-commitment', 'fiscal-trend', 'commitment-ageing', 'supplier-classes', 'compare',
  'down-payment-summary', 'dpc-chain-list',
  'invoice-timing', 'po-counts', 'supplier-po-counts',
]);
export const EUR_AREAS = Object.freeze(['procurement', 'payables', 'projects', 'suppliers', 'group-finance']);

// The routes that show Group EUR figures: registered reports in EUR_PAGES, Compare, the new Home
// (default #/home, and its legacy #/home-next alias), the Action centre and the business-area
// dashboards in EUR_AREAS. The old Home at #/home-classic never showed Group EUR.
export const supportsEur = (route, pageId = null) =>
  route?.name === 'home'
  || route?.name === 'home-next'
  || route?.name === 'compare'
  || route?.name === 'needs'
  || (route?.name === 'area' && EUR_AREAS.includes(route?.id))
  || (route?.name === 'report' && EUR_PAGES.includes(pageId));

const KEY = 'jod-group-eur';
const PARAM = 'currency=EUR';

export const eurInAddress = (hash) => String(hash ?? '').split('?')[1]?.split('&').includes(PARAM) ?? false;

export function readEurChoice(storage, hash) {
  if (eurInAddress(hash)) return true;
  try {
    return storage?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function writeEurChoice(storage, chosen) {
  try {
    if (chosen) storage?.setItem(KEY, '1');
    else storage?.removeItem(KEY);
  } catch {
    // Blocked storage: the choice lasts as long as the page is open.
  }
}

// An address with the choice in it sets it where the entry is new: a link or a typed address. An entry reached again
// with Back or Forward was marked when first shown, and keeps the reader's last choice.
const SEEN = 'jodSeen';
export const seenEntry = (history) => Boolean(history.state?.[SEEN]);
export function markEntry(history) {
  if (!seenEntry(history)) history.replaceState({ ...history.state, [SEEN]: true }, '');
}

/** The same address with the choice in it, or without it. */
export function addressWithEur(hash, shown) {
  const [path, query = ''] = String(hash ?? '').split('?');
  const pairs = query.split('&').filter((pair) => pair && pair !== PARAM);
  if (shown) pairs.push(PARAM);
  return pairs.length ? `${path}?${pairs.join('&')}` : path;
}
