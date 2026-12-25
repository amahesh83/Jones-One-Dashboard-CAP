// A list on Admin Settings that an admin replaces with a CSV file: what it holds, and replacing it. The file is read in
// the page and sent whole; the service checks every line and audits the change.
import { useCallback, useEffect, useRef, useState } from 'react';
import { actionWithCsrf, json } from '../../api.js';
import { MOST_BYTES, counted, fileRows, refusedWords, replacedWords } from './csv-list.js';

// list: { service, title, intro, noun, fileLabel, tableLabel, columns: [[heading, cell(row)]], keyOf, summary(rows) }
export default function CsvList({ list: given }) {
  const { service, title, intro, noun, fileLabel, tableLabel, columns, keyOf, summary } = given;
  const [list, setList] = useState({ loading: true, rows: null, failed: false });
  const [chosen, setChosen] = useState(null); // { name, csv, rows }
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { words, wrong }
  const input = useRef(null);
  const latest = useRef(0);

  const read = useCallback(async () => {
    const mine = ++latest.current;
    setList((held) => ({ ...held, loading: true, failed: false }));
    try {
      const body = await json(`${service}list()`);
      if (!Array.isArray(body.value)) throw new Error('not a list');
      if (mine === latest.current) setList({ loading: false, rows: body.value, failed: false });
    } catch {
      if (mine === latest.current) setList((held) => ({ loading: false, rows: held.rows, failed: true }));
    }
  }, [service]);
  useEffect(() => { read(); }, [read]);

  const clear = () => {
    setChosen(null);
    setAsking(false);
    if (input.current) input.current.value = '';
  };
  const choose = async (event) => {
    const file = event.target.files?.[0];
    setAsking(false);
    setNotice(null);
    setChosen(null);
    if (!file) return;
    if (file.size > MOST_BYTES) {
      setNotice({ words: refusedWords({ status: 413 }), wrong: true });
      return;
    }
    const csv = await file.text();
    setChosen({ name: file.name, csv, rows: fileRows(csv) });
  };
  const replace = async () => {
    setBusy(true);
    try {
      const response = await actionWithCsrf(service, `${service}upload`, { csv: chosen.csv });
      setNotice({ words: replacedWords(await response.json()), wrong: false });
      clear();
      await read();
    } catch (error) {
      setAsking(false);
      setNotice({ words: refusedWords(error), wrong: true });
    } finally {
      setBusy(false);
    }
  };

  const rows = list.rows ?? [];
  return (
    <section className="panel admin-settings-group admin-account-list" aria-label={title}>
      <h2>{title}</h2>
      <p>{intro}</p>
      {list.loading && list.rows === null && <p role="status">Loading the list…</p>}
      {list.failed && <p role="alert" className="admin-settings-error">
        The list could not be loaded.{' '}
        <button type="button" className="btn" onClick={read}>Retry the list</button>
      </p>}
      {list.rows !== null && <p><strong>{summary(rows)}</strong></p>}
      {rows.length > 0 && (
        <details>
          <summary>Show the list</summary>
          <div className="admin-account-wrap" role="region" aria-label={tableLabel} tabIndex="0">
            <table className="plain-table">
              <thead><tr>{columns.map(([name]) => <th key={name} scope="col">{name}</th>)}</tr></thead>
              <tbody>{rows.map((row) => (
                <tr key={keyOf(row)}>{columns.map(([name, cell]) => <td key={name}>{cell(row)}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      )}
      <label className="admin-account-file">
        {fileLabel}
        <input ref={input} type="file" accept=".csv,text/csv" onChange={choose} disabled={busy} />
      </label>
      {chosen && !asking && <p>
        {chosen.name}: {counted(chosen.rows, noun)}.{' '}
        <button type="button" className="btn" onClick={() => setAsking(true)}>Replace the list</button>
      </p>}
      {chosen && asking && <div className="admin-account-confirm" role="group" aria-label="Confirm the replacement">
        <p>Replace the whole list ({rows.length} now) with the {chosen.rows} in {chosen.name}?</p>
        <button type="button" className="btn" onClick={replace} disabled={busy}>{busy ? 'Replacing…' : 'Yes, replace it'}</button>
        <button type="button" className="btn" onClick={clear} disabled={busy}>Cancel</button>
      </div>}
      {notice && <p role={notice.wrong ? 'alert' : 'status'}
        className={notice.wrong ? 'admin-setting-action-error' : 'admin-settings-action-notice'}>{notice.words}</p>}
    </section>
  );
}
