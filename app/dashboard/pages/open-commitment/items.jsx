// Pilot U3: the order lines of one PO group, below its Open Commitment total. The rows, the typed filters and the
// search are held only in this component's memory: nothing of them goes to the address, storage or the console.
// With `eur` the lines are the company's in group currency EUR, each amount converted by the server, with the original
// open amount and the rate beside it.
import { useEffect, useRef, useState } from 'react';
import { actionWithCsrf } from '../../api.js';
import { datedText } from '../../date-format.js';
import { eurAmountColumns, eurReason, eurRefused, money } from '../../eur-figures.jsx';
import { EurAmount } from '../../eur-parts.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { isVersionChangedFailure } from '../../service-state.js';
import { typedMoney } from '../po-overview/procurement-cf.js';
import { AGE_BANDS, FILTER_FIELDS, ITEM_SORT, endsView, errorWords, exploreRequest, readFilters } from './items-request.js';

const SERVICE = 'odata/v4/open-commitment-detail/';
const EMPTY = { search: '', supplier_code: '', purchasing_group: '', date_from: '', date_to: '', open_min: '', open_max: '' };

const amount = (key, label) => ({
  key, label, amount: true, sortable: key === 'open',
  typed: { role: 'amount', isoField: 'currency', companyField: 'company_code', basisField: 'basis' },
});

function notes(row) {
  return [
    row.return_item && 'Return',
    row.delivery_completed && 'Delivery completed',
    row.final_invoice && 'Final invoice',
    row.invoice_expected === false && 'No invoice expected',
    row.row_check === null && 'Too many receipts and invoices to show the other amounts here',
  ].filter(Boolean).join(' · ');
}

const COLUMNS = [
  { key: 'document_key', label: 'Order' },
  { key: 'line_key', label: 'Item', pinned: true, sortable: false },
  { key: 'document_date', label: 'Order date' },
  { key: 'age_days', label: 'Age (days)' },
  { key: 'bucket', label: 'Age band', sortable: false },
  amount('open', 'Open'),
  amount('ordered', 'Ordered'),
  amount('received', 'Received'),
  amount('invoiced', 'Invoiced'),
  { key: 'supplier_code', label: 'Supplier', sortable: false,
    render: (row) => [row.supplier_code, row.supplier_name].filter(Boolean).join(' · ') },
  { key: 'purchasing_group', label: 'Purchasing group', sortable: false },
  { key: 'notes', label: 'Notes', sortable: false, render: notes },
];

// A line's EUR amount. One of a line with too much history is not there to convert, and the note says so; any other
// missing one has no rate, and is never zero.
function eurLine(key, label, preferences) {
  return {
    key, label: `${label}, EUR`, amount: true, sortable: key === 'open',
    render: (row) => {
      if (row[key] !== null && row[key] !== undefined) return money(row[key], 'EUR', preferences) ?? '—';
      return key !== 'open' && row.row_check === null ? '—' : <EurAmount state="no-rate" />;
    },
  };
}

function eurColumns(preferences) {
  const rateColumns = eurAmountColumns(preferences).filter(({ key }) => ['rate_type', 'rate', 'rate_valid_from'].includes(key));
  const at = COLUMNS.findIndex(({ key }) => key === 'open');
  return [
    ...COLUMNS.slice(0, at),
    eurLine('open', 'Open', preferences),
    { key: 'original_open', label: 'Original open amount', amount: true, sortable: false,
      render: (row) => money(row.original_open, row.original_currency, preferences) ?? '—' },
    ...rateColumns.map((column) => ({ ...column, sortable: false })),
    eurLine('ordered', 'Ordered', preferences),
    eurLine('received', 'Received', preferences),
    eurLine('invoiced', 'Invoiced', preferences),
    ...COLUMNS.slice(at + 4),
  ];
}

const EUR_SORT = { ...ITEM_SORT, labels: { ...ITEM_SORT.labels, open: 'Open, EUR' } };
const EUR_FILTER_FIELDS = FILTER_FIELDS.map((field) => (field.key.startsWith('open_')
  ? { ...field, label: `${field.label}, EUR` } : field));

const lines = (count) => `${count} order ${Number(count) === 1 ? 'line' : 'lines'}`;

// The server's sums in EUR. One with lines that have no rate is the converted part only, and is not called a total.
function EurTotals({ answer, preferences }) {
  const rate = `${answer.rate_type} rate`;
  const figure = (total, without) => {
    if (total === null || total === undefined) return <>no EUR amount: no {rate}</>;
    const shown = <strong>{money(total, 'EUR', preferences)}</strong>;
    return Number(without) ? <>{shown} converted, incomplete: {lines(without).replace('order ', '')} with no {rate}</> : shown;
  };
  const filtered = answer.ties && answer.filtered_rows !== answer.population_rows;
  return (
    <p className="open-commitment-items-totals">
      Published figure in EUR: {figure(answer.parent_total, answer.lines_without_rate)}.{' '}
      {answer.ties && <>{lines(answer.filtered_rows)}{filtered ? ' match' : ' open'}: {figure(answer.filtered_total, answer.filtered_without_rate)}
        {filtered ? <>, of {lines(answer.population_rows)}: {figure(answer.population_total, answer.lines_without_rate)}</> : null}. </>}
      {answer.published_at && <>Published {datedText(String(answer.published_at).slice(0, 10))}.</>}
    </p>
  );
}

function Totals({ answer, group }) {
  const money = (total) => typedMoney(total, { iso: group.currency, company: group.company_code, basis: group.basis }).display;
  const filtered = answer.ties && answer.filtered_rows !== answer.population_rows;
  return (
    <p className="open-commitment-items-totals">
      {answer.parent_total !== null && <>Published total <strong>{money(answer.parent_total)}</strong>. </>}
      {answer.ties && <>{lines(answer.filtered_rows)}{filtered ? ' match' : ' open'}, {money(answer.filtered_total)}
        {filtered ? <>, of {lines(answer.population_rows)}, {money(answer.population_total)}</> : null}. </>}
      {answer.published_at && <>Published {datedText(String(answer.published_at).slice(0, 10))}.</>}
    </p>
  );
}

export default function OrderItems({ companies, group, version, ageGroup, onAgeGroup, onBack, onRefresh, focusOnOpen, eur = null }) {
  const [draft, setDraft] = useState(EMPTY);
  const [applied, setApplied] = useState({});
  const [problem, setProblem] = useState('');
  const [answer, setAnswer] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [ended, setEnded] = useState(null);
  const detailVersion = useRef(null);
  const heading = useRef(null);
  const title = eur ? `${group.company_code} · EUR`
    : `${group.company_code} · ${group.basis === 'LOCAL' ? 'Local' : 'Document'} · ${group.currency}`;
  const words = (error) => (eur && eurRefused(error) ? eurReason(error) : errorWords(error));

  useEffect(() => { if (focusOnOpen) heading.current?.focus(); }, [focusOnOpen]);

  function clear() {
    setDraft(EMPTY);
    setApplied({});
    setProblem('');
    onAgeGroup(undefined);
  }

  const source = {
    key: JSON.stringify([companies, group.company_code, group.basis, group.currency, version, ageGroup ?? '', attempt,
      eur?.rateType ?? '']),
    errorText: words,
    async load({ marker, pageSize, sort, filters, signal }) {
      setAnswer(null);
      let data;
      try {
        const response = await actionWithCsrf(SERVICE, `${SERVICE}explore`, exploreRequest({
          companies, group, version, detailVersion: detailVersion.current, ageGroup, filters, sort, pageSize, marker,
          rateType: eur?.rateType,
        }), { signal });
        data = await response.json();
      } catch (error) {
        // Another rate type: the page reads its EUR figures again, and these lines with them.
        if (!signal.aborted && eur && error?.code === 'RateTypeChanged') {
          eur.onRateChanged();
          return { rows: [] };
        }
        // A newer version in EUR withholds the report's figures and lines until it is refreshed.
        if (!signal.aborted && eur && eur.onVersionChanged && isVersionChangedFailure(error)) {
          eur.onVersionChanged();
          return { rows: [] };
        }
        if (!signal.aborted && endsView(error)) {
          setDraft(EMPTY);
          setApplied({});
          setProblem('');
          detailVersion.current = null;
          setEnded(error);
        }
        throw error;
      }
      // A late answer changes nothing: the table drops its rows, and its totals are dropped here.
      if (signal.aborted) return { rows: [] };
      // Every later request stays on the version the first answer was read from.
      if (Number.isInteger(data.detail_version)) detailVersion.current = data.detail_version;
      setAnswer(data);
      let notice;
      if (data.state === 'WAITING') {
        notice = <>Transactions not available yet. <button type="button" className="linkish"
          onClick={() => { detailVersion.current = null; setAttempt((value) => value + 1); }}>Check again</button></>;
      } else if (data.state === 'NO_ROWS') notice = 'Nothing open here.';
      else if (data.filtered_rows === 0) {
        notice = <>No match. <button type="button" className="linkish" onClick={clear}>Clear filters</button></>;
      }
      return {
        rows: data.state === 'READY'
          ? data.rows.map((row) => ({ ...row, company_code: group.company_code, basis: group.basis,
            ...(eur ? { rate_type: data.rate_type } : {}) })) : [],
        total: data.filtered_rows,
        nextMarker: data.next_marker,
        notice,
      };
    },
  };

  const field = (key, label, type = 'text') => (
    <label key={key}>{label}
      <input type={type} value={draft[key]} autoComplete="off"
        onChange={(event) => setDraft((now) => ({ ...now, [key]: event.target.value }))} />
    </label>
  );

  function apply(event) {
    event.preventDefault();
    const read = readFilters(draft);
    setProblem(read.error ?? '');
    if (!read.error) setApplied(read.filters);
  }

  return (
    <section className="open-commitment-items" aria-label="Order lines">
      <h2 ref={heading} tabIndex={-1}>Order lines · {title}</h2>
      <button type="button" className="linkish" onClick={onBack}>Back to totals</button>
      {answer && (eur ? <EurTotals answer={answer} preferences={eur.preferences} /> : <Totals answer={answer} group={group} />)}
      <form onSubmit={apply} aria-label="Find order lines">
        <fieldset className="open-commitment-items-filters" disabled={ended !== null}>
          {field('search', 'Order or supplier code starts with')}
          <label>Age band
            <select value={ageGroup ?? ''} onChange={(event) => onAgeGroup(event.target.value || undefined)}>
              <option value="">All ages</option>
              {AGE_BANDS.map((band) => <option key={band.value} value={band.value}>{band.label}</option>)}
            </select>
          </label>
          {field('supplier_code', 'Supplier code')}
          {field('purchasing_group', 'Purchasing group')}
          {field('date_from', 'Ordered from', 'date')}
          {field('date_to', 'Ordered to', 'date')}
          {field('open_min', eur ? 'Open from, EUR' : 'Open from')}
          {field('open_max', eur ? 'Open to, EUR' : 'Open to')}
          <span className="open-commitment-items-actions">
            <button type="submit" className="btn sm">Apply</button>
            <button type="button" className="btn ghost sm" onClick={clear}>Clear</button>
          </span>
          {problem && <p role="alert">{problem}</p>}
        </fieldset>
      </form>
      {ended ? (
        <p role="alert">{words(ended)}{' '}
          {ended.status === 409 || ended.code === 'VersionChanged'
            ? <button type="button" className="linkish" onClick={onRefresh}>Refresh</button> : null}</p>
      ) : <ReportRows
        ariaLabel="Order line rows"
        heading=""
        tableLabel={`Order lines ${title}`}
        columns={eur ? eurColumns(eur.preferences) : COLUMNS}
        rowKey={(row) => row.row_key}
        source={source}
        filterFields={eur ? EUR_FILTER_FIELDS : FILTER_FIELDS}
        filters={applied}
        sortSpec={eur ? EUR_SORT : ITEM_SORT}
        paged
        stacked
        emptyMessage="Nothing open here."
        loadingMessage="Loading order lines…"
        onRefresh={onRefresh}
      />}
      <p className="open-commitment-table-hint">Export of these rows is not available yet.</p>
    </section>
  );
}
