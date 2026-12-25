// AUD-31: the shell, Home and the reports all need the authorised company list.
// They share one read of it instead of asking again for the same data.
import { json } from './api.js';

const MY_COMPANIES_URL = 'odata/v4/companies/myCompanies()';
let shared = null;
let underWay = false;
let lastCount = null;

// How many companies the last answer held, so that a screen can hold the right room while it reads them again.
export const knownCompanyCount = () => lastCount;

// `fresh` asks the server again (after an access change or an explicit refresh).
// `current` joins a read already under way but never takes an earlier answer:
// opening Home checks the list again, so an ended session shows there.
// A failed read is never kept, so the next caller asks again.
export function readMyCompanies({ fresh = false, current = false } = {}) {
  if (fresh || !shared || (current && !underWay)) {
    const read = json(MY_COMPANIES_URL).then(
      (result) => {
        if (shared === read) { underWay = false; lastCount = result?.value?.length ?? null; }
        return result;
      },
      (error) => {
        if (shared === read) { shared = null; underWay = false; }
        throw error;
      },
    );
    shared = read;
    underWay = true;
  }
  return shared;
}
