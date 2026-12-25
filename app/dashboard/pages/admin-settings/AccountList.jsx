// The intercompany account list on Admin Settings: what it holds, and replacing it with a CSV file. The file is read
// in the page and sent whole; the service checks every line and audits the change.
import { useCallback, useEffect, useRef, useState } from 'react';
import { actionWithCsrf, json } from '../../api.js';
import { datedText } from '../../date-format.js';
import {
  DIRECTIONS, MOST_BYTES, NATURES, STATES, fileAccounts, listSummary, refusedWords, replacedWords,
} from './account-list.js';

const SERVICE = 'odata/v4/intercompany-accounts/';

export default function AccountList() {
  const [list, setList] = useState({ loading: true, rows: null, failed: false });
  const [chosen, setChosen] = useState(null); // { name, csv, accounts }
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { words, wrong }
  const input = useRef(null);
  const latest = useRef(0);

  const read = useCallback(async () => {
    const mine = ++latest.current;
    setList((held) => ({ ...held, loading: true, failed: false }));
    try {
      const body = await json(`${SERVICE}list()`);
      if (!Array.isArray(body.value)) throw new Error('not a list');
      if (mine === latest.current) setList({ loading: false, rows: body.value, failed: false });
    } catch {
      if (mine === latest.current) setList((held) => ({ loading: false, rows: held.rows, failed: true }));
    }
  }, []);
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
    setChosen({ name: file.name, csv, accounts: fileAccounts(csv) });
  };
  const replace = async () => {
    setBusy(true);
    try {
      const response = await actionWithCsrf(SERVICE, `${SERVICE}upload`, { csv: chosen.csv });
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
    <section className="panel admin-settings-group admin-account-list" aria-label="Intercompany account list">
      <h2>Intercompany account list</h2>
      <p>Which G/L accounts are goods and services, dividends, loans, other or clearing. Finance confirms each account.
        A file replaces the whole list. A report already published on a load is not rebuilt, so a change shows after the
        next load.</p>
      {list.loading && list.rows === null && <p role="status">Loading the list…</p>}
      {list.failed && <p role="alert" className="admin-settings-error">
        The list could not be loaded.{' '}
        <button type="button" className="btn" onClick={read}>Retry the list</button>
      </p>}
      {list.rows !== null && <p><strong>{listSummary(rows)}</strong></p>}
      {rows.length > 0 && (
        <details>
          <summary>Show the list</summary>
          <div className="admin-account-wrap" role="region" aria-label="Accounts" tabIndex="0">
            <table className="plain-table">
              <thead><tr>{['Chart', 'Account', 'Nature', 'Direction', 'State', 'Changed by', 'Changed on']
                .map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
              <tbody>{rows.map((row) => (
                <tr key={`${row.chart}|${row.account}`}>
                  <td>{row.chart}</td><td>{row.account}</td><td>{NATURES[row.nature] ?? row.nature}</td>
                  <td>{DIRECTIONS[row.direction] ?? '—'}</td><td>{STATES[row.state] ?? row.state}</td>
                  <td>{row.changed_by}</td><td>{row.changed_at ? datedText(row.changed_at) : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      )}
      <label className="admin-account-file">
        CSV file with the columns chart, account, nature, direction, state
        <input ref={input} type="file" accept=".csv,text/csv" onChange={choose} disabled={busy} />
      </label>
      {chosen && !asking && <p>
        {chosen.name}: {chosen.accounts} {chosen.accounts === 1 ? 'account' : 'accounts'}.{' '}
        <button type="button" className="btn" onClick={() => setAsking(true)}>Replace the list</button>
      </p>}
      {chosen && asking && <div className="admin-account-confirm" role="group" aria-label="Confirm the replacement">
        <p>Replace the whole list ({rows.length} now) with the {chosen.accounts} in {chosen.name}?</p>
        <button type="button" className="btn" onClick={replace} disabled={busy}>{busy ? 'Replacing…' : 'Yes, replace it'}</button>
        <button type="button" className="btn" onClick={clear} disabled={busy}>Cancel</button>
      </div>}
      {notice && <p role={notice.wrong ? 'alert' : 'status'}
        className={notice.wrong ? 'admin-setting-action-error' : 'admin-settings-action-notice'}>{notice.words}</p>}
    </section>
  );
}
