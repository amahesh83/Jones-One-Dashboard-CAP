// Shared approved scoped Export dialog.
// Before a server file download starts it states the report and dataset view,
// selected companies, coverage gaps, effective dates, data version, currency
// basis, ISO currency codes, applied filters, exclusions, the row count (or
// that it is unknown) and the server's row limit. Downloads run through the
// caller's authorised service endpoint with an AbortController, so closing the
// dialog cancels an in-flight request and no file is saved on failure.
import { useEffect, useId, useRef, useState } from 'react';
import { Modal } from './ui.jsx';
import { EXPORT_BUSY_TEXT, isExportBusy, rowLimitText } from './export-limits.js';

const DIALOG_STYLES = `
.export-dialog-lead { margin: 0; line-height: 1.55; }
.export-dialog-note { margin: 0; color: var(--muted); font-size: .82rem; line-height: 1.5; }
.export-dialog-facts { display: grid; gap: 10px; margin: 0; }
.export-dialog-facts > div { display: grid; grid-template-columns: minmax(130px, .42fr) minmax(0, 1fr); gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); }
.export-dialog-facts > div:last-child { border-bottom: 0; }
.export-dialog-facts dt { margin: 0; color: var(--muted); font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
.export-dialog-facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; line-height: 1.5; }
.export-dialog-facts ul { margin: 0; padding-left: 18px; display: grid; gap: 4px; }
.export-dialog-status { margin: 0; color: var(--muted); font-size: .85rem; }
.export-dialog-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.export-dialog-format { display: flex; align-items: center; gap: 10px; margin: 0 auto 0 0; padding: 0; border: 0; min-width: 0; }
.export-dialog-format legend { padding: 0; margin-right: 2px; color: var(--muted); font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
.export-dialog-format label { display: inline-flex; align-items: center; gap: 5px; font-size: .86rem; cursor: pointer; }
.export-dialog-format input { margin: 0; }
@media (max-width: 520px) {
  .export-dialog-facts > div { grid-template-columns: 1fr; gap: 2px; }
  .export-dialog-format { flex-basis: 100%; }
}
`;

function factValue(value) {
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
  return value || 'Not available';
}

export function ExportDialog({
  reportTitle = 'Report',
  dataset = '',
  companies = '',
  coverageNote = '',
  unpublishedCompanies = [],
  dateLabel = 'Effective dates',
  dateRange = '',
  version,
  basis = '',
  isoCurrencies = [],
  appliedFilters = [],
  exclusions = [],
  rowCount = null,
  initialFormat = 'csv',
  onDownload,
  onError,
  // The server refused as busy after the dialog was closed, so the page has to say it.
  onBusyAfterClose,
  onClose,
}) {
  const controllerRef = useRef(null);
  // Set when the dialog is closed while the server is still making the file: the download goes on.
  const keptRef = useRef(false);
  const mountedRef = useRef(true);
  const formatName = useId();
  const [format, setFormat] = useState(initialFormat === 'xlsx' ? 'xlsx' : 'csv');
  const [busy, setBusy] = useState(null);
  const [refusedBusy, setRefusedBusy] = useState(false);

  useEffect(() => () => {
    mountedRef.current = false;
    if (!keptRef.current) controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    onClose?.();
  }

  async function start(format) {
    if (busy || !onDownload) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(format);
    setRefusedBusy(false);
    try {
      await onDownload(format, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      onClose?.();
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      if (!mountedRef.current) {
        if (keptRef.current) (isExportBusy(error) ? onBusyAfterClose : onError)?.(error);
        return;
      }
      // Another large export is in hand: the dialog stays, says so, and the person can try again.
      if (isExportBusy(error)) {
        setRefusedBusy(true);
        return;
      }
      onError?.(error);
      onClose?.();
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (mountedRef.current && !controller.signal.aborted) setBusy(null);
    }
  }

  function keepPreparing() {
    keptRef.current = true;
    onClose?.();
  }

  const rowLimit = rowLimitText(format);
  const versionText = Number.isInteger(version) || (typeof version === 'string' && version !== '')
    ? `Data version ${version} (v${version})`
    : 'Unknown';
  const countText = Number.isInteger(rowCount) && rowCount >= 0
    ? `${rowCount} invoice line${rowCount === 1 ? '' : 's'}`
    : 'Unknown until the server prepares the file; the downloaded notes report the exact row count.';
  const gaps = [
    coverageNote || 'Coverage has not been reported for this scope.',
    unpublishedCompanies.length > 0
      ? `Not published for: ${unpublishedCompanies.join(', ')}.`
      : 'No selected company is withheld as unpublished.',
  ];

  return (
    <Modal
      title={`Export ${reportTitle}`}
      onClose={cancel}
      className="export-dialog"
      footer={(
        <div className="export-dialog-actions">
          <fieldset className="export-dialog-format">
            <legend>File format</legend>
            <label>
              <input
                type="radio"
                name={formatName}
                value="csv"
                checked={format === 'csv'}
                disabled={Boolean(busy)}
                onChange={() => setFormat('csv')}
              />
              CSV
            </label>
            <label>
              <input
                type="radio"
                name={formatName}
                value="xlsx"
                checked={format === 'xlsx'}
                disabled={Boolean(busy)}
                onChange={() => setFormat('xlsx')}
              />
              Excel
            </label>
          </fieldset>
          <button type="button" className="btn ghost sm" onClick={cancel}>Cancel</button>
          <button type="button" className="btn primary sm" disabled={Boolean(busy)} onClick={() => start(format)}>
            {format === 'xlsx' ? 'Download Excel' : 'Download CSV'}
          </button>
        </div>
      )}
    >
      <style>{DIALOG_STYLES}</style>
      <p className="export-dialog-lead">
        All matching rows in the full company scope are exported by the server as CSV or Excel.
        Rows shown on screen may be a slice or one page and do not limit the file.
      </p>
      <p className="export-dialog-note">
        Full company scope · Row limit {rowLimit} rows maximum · Read-only server export.
      </p>
      <dl className="export-dialog-facts">
        <div>
          <dt>Report</dt>
          <dd>{reportTitle}</dd>
        </div>
        <div>
          <dt>View / dataset</dt>
          <dd>{factValue(dataset || `${reportTitle} rows`)}</dd>
        </div>
        <div>
          <dt>File format</dt>
          <dd>{format === 'xlsx' ? 'Excel workbook (.xlsx)' : 'CSV (.csv)'}</dd>
        </div>
        <div>
          <dt>Selected companies</dt>
          <dd>{factValue(companies)}</dd>
        </div>
        <div>
          <dt>Coverage and gaps</dt>
          <dd>
            <ul>
              {gaps.map((gap) => <li key={gap}>{gap}</li>)}
            </ul>
          </dd>
        </div>
        <div>
          <dt>{dateLabel}</dt>
          <dd>Posting dates: {factValue(dateRange || 'All posting dates')}</dd>
        </div>
        <div>
          <dt>Data version</dt>
          <dd>{versionText}</dd>
        </div>
        <div>
          <dt>Currency basis</dt>
          <dd>{factValue(basis)}</dd>
        </div>
        <div>
          <dt>Currencies (ISO 4217)</dt>
          <dd>{isoCurrencies.length ? isoCurrencies.join(', ') : 'Unknown until totals load'}</dd>
        </div>
        <div>
          <dt>Applied filters</dt>
          <dd>{appliedFilters.length ? appliedFilters.join('; ') : 'None on screen — company scope and posting dates only.'}</dd>
        </div>
        <div>
          <dt>Exclusions</dt>
          <dd>
            <ul>
              {exclusions.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </dd>
        </div>
        <div>
          <dt>Row count</dt>
          <dd>{countText}</dd>
        </div>
        <div>
          <dt>Row limit</dt>
          <dd>
            {rowLimit} rows maximum. If more than {rowLimit} rows match,
            the server refuses the export and asks you to narrow the company or date scope. It never truncates silently.
          </dd>
        </div>
      </dl>
      {busy && (
        <p role="status" className="export-dialog-status">
          Preparing {busy === 'xlsx' ? 'Excel' : 'CSV'} export from the server… A large file can take a few
          minutes; the download starts when it is ready.{' '}
          <button type="button" className="btn ghost sm" onClick={keepPreparing}>Close and keep preparing</button>
        </p>
      )}
      {refusedBusy && <p role="status" className="export-dialog-status">{EXPORT_BUSY_TEXT}</p>}
    </Modal>
  );
}
