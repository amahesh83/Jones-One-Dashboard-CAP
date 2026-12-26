// A refused EUR export or read with VersionChanged withholds the EUR answer until the report is refreshed.
// RateTypeChanged is another 409 and keeps its own handling.
import { isVersionChangedFailure } from './service-state.js';

export const isEurVersionChanged = (error) => error?.code !== 'RateTypeChanged' && isVersionChangedFailure(error);

// In Group EUR a version conflict hides the EUR answer; company currency keeps its own read.
export const eurDataForVersion = (groupEur, conflict, data) => (groupEur && conflict ? null : data);
