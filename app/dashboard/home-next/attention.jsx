// Needs attention on the new Home: at most four, and never "nothing" before every check has answered.
import { useState } from 'react';
import { JoDialog } from '../compare-common.jsx';
import { datedText } from '../date-format.js';
import { attentionView } from './attention-model.js';
import { moneyText } from './money.js';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const lines = (count) => `${count} ${count === 1 ? 'line' : 'lines'}`;

function ageDetail(item) {
  const date = item.keyDate ? datedText(item.keyDate) : null;
  const bits = [];
  if (item.eurView) {
    bits.push('EUR');
    if (item.rateType) bits.push(`rate type ${item.rateType}`);
  } else if (item.currency) {
    bits.push(item.currency);
  }
  if (date) bits.push(date);
  return bits.join(', ');
}

function notConverted(row, preferences) {
  const amount = row.amount === null || row.amount === undefined || row.amount === ''
    ? row.currency : moneyText({ currency: row.currency, total: row.amount }, preferences, 'exact');
  return `${amount} (${lines(row.lines)})`;
}

export function Attention({ needs, figures, mix, age, eur = false, preferences = null, companies, onNavigate, onMissing }) {
  const { items, pending, unavailable } = attentionView({ needs, figures, mix, age, eur, preferences });
  const [why, setWhy] = useState(null);
  const nameOf = (code) => companies.find((company) => company.code === code)?.name || code;
  const content = {
    origin: (item) => ({
      title: plural(item.count, 'group of invoices with an incomplete origin', 'groups of invoices with an incomplete origin'),
      open: () => onNavigate('needs'),
    }),
    missing: (item) => ({
      title: plural(item.codes.length, 'company has figures missing', 'companies have figures missing'),
      detail: item.codes.map(nameOf).join(', '),
      open: onMissing,
    }),
    'eur-rate': (item) => ({
      title: `EUR rate missing for ${plural(item.figures.length, 'figure', 'figures')}`,
      detail: item.figures.map((figure) => figure.label).filter(Boolean).join(', '),
      open: () => setWhy(item),
    }),
    'over-90': (item) => ({
      title: item.incomplete
        ? 'Share of Open Commitment over 90 days old: Incomplete'
        : `Share of Open Commitment over 90 days old: ${item.share.text}`,
      detail: ageDetail(item),
      open: () => onNavigate('commitment-ageing'),
    }),
    'no-po': (item) => ({
      title: `${item.company.name}: ${item.company.share}% of invoice lines have no PO`,
      detail: 'The highest share of the chosen companies',
      href: withoutPoHref(item.company.code),
    }),
  };
  return (
    <section className="hn-panel hn-attention" aria-label="Needs attention">
      <h2>Needs attention</h2>
      <ul>
        {items.map((item) => {
          const { title, detail, open, href } = content[item.key](item);
          const body = <><b>{title}</b>{detail && <span>{detail}</span>}</>;
          return (
            <li key={item.key}>
              {href ? <a href={href}>{body}</a> : <button type="button" onClick={open}>{body}</button>}
            </li>
          );
        })}
      </ul>
      {pending && !items.length && <span className="hn-wait" aria-hidden="true" />}
      {!pending && unavailable && <p className="hn-text">Some checks are not available</p>}
      {!pending && !unavailable && !items.length && <p className="hn-text">Nothing needs attention for this choice</p>}
      <button type="button" className="hn-link" onClick={() => onNavigate('needs')}>Open Action centre</button>
      {why && (
        <JoDialog
          title="Why EUR is incomplete"
          onClose={() => setWhy(null)}
          footer={<button type="button" className="jo-btn primary" onClick={() => setWhy(null)}>Close</button>}
        >
          <div className="hn-why">
            {why.figures.map((figure) => (
              <section key={figure.key || figure.label}>
                <h3>{figure.label || figure.key}</h3>
                {figure.rows.length ? (
                  <ul>
                    {figure.rows.map((row, index) => (
                      <li key={`${row.currency}-${index}`}>{notConverted(row, preferences)}</li>
                    ))}
                  </ul>
                ) : <p>No lines are listed as not converted.</p>}
              </section>
            ))}
            <p>The rate is added in SAP by Finance and arrives with the next load.</p>
          </div>
        </JoDialog>
      )}
    </section>
  );
}

export const withoutPoHref = (code) => `#/report/invoiced/rows?slice=${encodeURIComponent(`company=${code};origin=NON_PO`)}`;
