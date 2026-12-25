// How an age bucket of Payables Ageing is written. The server's `MIGRATED` group holds the items moved over from the
// old system: their posting date is the day they were uploaded, so they have no real age.
export const MIGRATED = 'MIGRATED';
export const MIGRATED_NOTE = 'not aged: posting date is the upload day';

export const bucketLabel = (bucket) => (bucket === MIGRATED ? 'Migration items' : bucket);
