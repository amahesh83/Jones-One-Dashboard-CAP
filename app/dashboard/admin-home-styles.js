// Scoped styles for the Admin home landing. Design tokens (--ad-*) inherit
// from the Admin hub (.admin-hub) in light and dark themes; this file adds no
// global resets and nothing outside .admin-home.
export default `
.admin-home {
  container-type: inline-size;
  display: grid;
  gap: 14px;
  min-width: 0;
  color: var(--ad-ink, #142340);
}
.admin-home-head { display: grid; gap: 4px; min-width: 0; }
.admin-home-head p { margin: 0; max-width: 78ch; }
.admin-home h1 { overflow-wrap: anywhere; }
.admin-home h2 { overflow-wrap: anywhere; }
.admin-home h3 { overflow-wrap: anywhere; }
.admin-home :is(a, button, input):focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.admin-home .btn { min-height: 44px; }

.admin-home-search {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 16px 20px;
}
.admin-home-search-label {
  color: var(--ad-ink, #142340);
  font-size: .9rem;
  font-weight: 650;
}
.admin-home-search-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.admin-home .admin-home-search-row input[type='search'] {
  flex: 1 1 260px;
  width: 100%;
  min-width: 0;
  min-height: 44px;
}
.admin-home-search-count {
  margin: 0;
  min-height: 1.45em;
  color: var(--ad-sub, #556680);
  font-size: .82rem;
  font-weight: 600;
}
.admin-home-search-count:empty { min-height: 0; }

.admin-home-results { min-width: 0; }
.admin-home-result-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
  min-width: 0;
}
.admin-home-result {
  display: grid;
  gap: 4px;
  min-width: 0;
  min-height: 44px;
  padding: 10px 13px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  text-decoration: none;
  overflow-wrap: anywhere;
  transition: none;
}
a.admin-home-result:hover {
  border-color: var(--ad-blue, #295adc);
  background: var(--ad-mist, #f0f4fb);
  color: var(--ad-blue, #295adc);
}
.admin-home-result.is-unavailable {
  border-style: dashed;
  background: var(--ad-mist, #f0f4fb);
}
.admin-home-result-title {
  font-size: .95rem;
  font-weight: 680;
  line-height: 1.35;
}
.admin-home-result-detail {
  color: var(--ad-sub, #556680);
  font-size: .84rem;
  line-height: 1.5;
}
.admin-home-result-action {
  color: var(--ad-blue, #295adc);
  font-size: .84rem;
  font-weight: 650;
}
.admin-home-result-status {
  justify-self: start;
  color: var(--ad-sub, #556680);
  font-size: .8rem;
  font-weight: 650;
}
.admin-home-result-secondary {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin-top: 4px;
  color: var(--ad-blue, #295adc);
  font-size: .84rem;
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.admin-home-rules-search {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin-top: 8px;
  padding: 0 12px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-blue, #295adc);
  font-size: .88rem;
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
  overflow-wrap: anywhere;
}
.admin-home-empty {
  margin: 0;
  padding: 12px 14px;
  border: 1px dashed var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: var(--ad-mist, #f0f4fb);
  color: var(--ad-sub, #556680);
  font-size: .88rem;
  line-height: 1.5;
}

.admin-home-cards-section { display: grid; gap: 12px; min-width: 0; }
.admin-home-cards-section > h2 { margin: 0; }
.admin-home-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  align-items: stretch;
  min-width: 0;
}
.admin-home-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 44px;
  padding: 21px 24px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 17px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  box-shadow: var(--ad-shadow, 0 3px 7px #142c5104, 0 1px 2px #142c5105);
  text-decoration: none;
  overflow-wrap: anywhere;
  transition: none;
}
a.admin-home-card:hover {
  border-color: var(--ad-blue, #295adc);
  background: var(--ad-mist, #f0f4fb);
}
.admin-home-card h3 {
  margin: 0;
  font-size: 1.08rem;
  line-height: 1.35;
}
.admin-home-card-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  min-width: 0;
}
.admin-home-card-task {
  margin: 0;
  font-size: .92rem;
  font-weight: 560;
  line-height: 1.45;
}
.admin-home-card-subsections {
  margin: 0;
  color: var(--ad-sub, #556680);
  font-size: .8rem;
  line-height: 1.5;
}
.admin-home-card-note {
  margin: 0;
  color: var(--ad-sub, #556680);
  font-size: .82rem;
  line-height: 1.5;
}
.admin-home-card-action {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  min-height: 44px;
  padding-top: 2px;
  color: var(--ad-blue, #295adc);
  font-size: .88rem;
  font-weight: 680;
}
a.admin-home-card-action { text-decoration: underline; text-underline-offset: 2px; }
.admin-home-card-secondary {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  min-height: 44px;
  color: var(--ad-blue, #295adc);
  font-size: .84rem;
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.admin-home-card-included {
  display: grid;
  gap: 4px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--ad-line, #e1e7f0);
  min-width: 0;
}
.admin-home-card-included-title {
  margin: 0;
  color: var(--ad-sub, #556680);
  font-size: .76rem;
  font-weight: 700;
  line-height: 1.4;
}
.admin-home-card.is-unavailable {
  border-style: dashed;
  background: var(--ad-mist, #f0f4fb);
  box-shadow: none;
}
.admin-home-badge {
  display: inline-block;
  flex: none;
  padding: 4px 9px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 6px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-sub, #556680);
  font-size: .78rem;
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
}
.admin-home-card-unavailable-note {
  margin: 0;
  color: var(--ad-sub, #556680);
  font-size: .82rem;
  font-weight: 600;
  line-height: 1.5;
}

.admin-home-later { min-width: 0; }
.admin-home-later .admin-hub-list button { min-height: 44px; }

@container (max-width: 1060px) {
  .admin-home-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container (max-width: 620px) {
  .admin-home-cards { grid-template-columns: minmax(0, 1fr); }
  .admin-home-card,
  .admin-home-search { padding: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .admin-home .btn,
  .admin-home-card,
  .admin-home-result,
  .admin-home-result-secondary,
  .admin-home-rules-search,
  .admin-home-card-secondary,
  .admin-home-later .admin-hub-list button { transition: none !important; }
}
`;
