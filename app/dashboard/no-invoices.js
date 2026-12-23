// AUD-18: a company the server lists in no_activity was read by the load and has
// no invoices. Only the server's list decides; a company outside it stays
// "not published". This is said for invoice figures only, because such a
// company can still have older order lines.

export const quietCodes = (data, codes) => {
  const listed = new Set(data?.no_activity ?? data?.noActivity ?? []);
  return codes.filter((code) => listed.has(code));
};

// The year is the one the figures on hand were published for, never assumed.
export function noInvoicesText(years = []) {
  const found = [...new Set(years.filter(Boolean).map((value) => String(value).slice(0, 4)))];
  return found.length === 1 ? `No invoices in FY${found[0]}` : 'No invoices in the published data';
}
