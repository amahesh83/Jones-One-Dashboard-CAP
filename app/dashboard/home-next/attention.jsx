// Needs attention on the new Home: at most four, and never "nothing" before every check has answered.
import { attentionView } from './attention-model.js';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

export function Attention({ needs, figures, mix, companies, onNavigate, onMissing }) {
  const { items, pending, unavailable } = attentionView({ needs, figures, mix });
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
    </section>
  );
}

export const withoutPoHref = (code) => `#/report/invoiced/rows?slice=${encodeURIComponent(`company=${code};origin=NON_PO`)}`;
