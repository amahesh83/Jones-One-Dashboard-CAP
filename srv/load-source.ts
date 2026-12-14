// Which source labels a load may carry. A real load (the app loader, load/loader.ts) carries its own label, for example
// `qas-extract`; synthetic fixtures carry `synthetic`. A builder that works from RAW alone may accept either; one that
// takes canonical rows from its caller must still refuse a real load (there is no RAW-to-canonical mapping for it yet).
export const knownSource = (source: unknown): source is string => typeof source === 'string' && /^[a-z][a-z0-9-]{1,19}$/.test(source);
