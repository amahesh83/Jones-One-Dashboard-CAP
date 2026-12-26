// The Invoiced month drill from the new Home. In company currency the link keeps the company's own currency; in
// Group EUR it always names the EUR view, the rate type and the version the Home figure and months came from, so the
// report never silently opens in company currency or at another version.
import { EUR_RATE_TYPES } from '../eur-view.js';
import { invoicedDrillHash } from '../home-company-first.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const COMPANY = /^[A-Z0-9]{1,4}$/;

export function invoicedMonthDrillHash({ company = '', month = '', currency = '', eur = false, rateType = '', version = null } = {}) {
  if (!eur) return invoicedDrillHash({ company, month, basis: 'LOCAL', currency });
  if (typeof month !== 'string' || !MONTH.test(month)) return null;
  if (company !== '' && (typeof company !== 'string' || !COMPANY.test(company))) return null;
  if (!EUR_RATE_TYPES.includes(rateType)) return null;
  if (!Number.isInteger(version) || version < 1) return null;
  const parts = [`month=${month}`];
  if (company) parts.push(`company=${company}`);
  parts.push(`rateType=${rateType}`, `version=${version}`);
  return `#/report/invoiced/rows?slice=${encodeURIComponent(parts.join(';'))}&currency=EUR`;
}
