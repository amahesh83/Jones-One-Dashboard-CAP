// The export rules of the server (srv/export.ts exportLimits). The server does not send them, so they are
// stated here once for every screen; test/export-limits.test.js holds the two together.
export const EXPORT_ROW_LIMITS = Object.freeze({ csv: 500_000, xlsx: 5_000 });

export const rowLimitText = (format) => (EXPORT_ROW_LIMITS[format] ?? EXPORT_ROW_LIMITS.csv).toLocaleString('en-US');

export const EXPORT_LIMIT_TEXT = `CSV takes up to ${rowLimitText('csv')} rows and Excel up to ${rowLimitText('xlsx')}; a larger result is refused.`;

export const EXPORT_WORKING_TEXT = 'Preparing the file. A large file can take a few minutes; the download starts when it is ready.';

// A cancelled large export goes on in the server for a few minutes, so a new try can be refused for that too.
export const EXPORT_BUSY_TEXT = 'Another large export is running, or one you cancelled is still finishing. Try again in a few minutes.';

export const isExportBusy = (error) => error?.code === 'ExportBusy';
