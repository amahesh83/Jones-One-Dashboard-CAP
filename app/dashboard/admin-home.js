// Pure model for the Admin home landing (#/admin).
//
// No React, no DOM and no network access, so Node tests can import it directly.
// Every card comes from the approved Administration Centre home contract
// (04-Experience.md "Home"): six cards in fixed order, each with one task and
// one action. A card with no action is an honest unavailable state, never a
// dead link or button. Visibility is filtered by the signed-in roles before
// any search runs, so restricted names can never leak through results.

export const ADMIN_HOME_CARDS = Object.freeze([
  Object.freeze({
    id: 'report-rules',
    title: 'Report rules',
    roles: Object.freeze(['DASH_Admin']),
    task: 'Find the rule behind a report and review the workspace settings you can change today.',
    subsections: Object.freeze([
      'Company defaults',
      'Procurement',
      'Finance & Payables',
      'Projects & Margins',
      'Suppliers',
      'Group finance',
      'Shared definitions',
    ]),
    keywords: Object.freeze([
      'report rules', 'rules', 'settings', 'definitions', 'workspace defaults',
      'company defaults', 'procurement', 'finance', 'finance & payables', 'projects',
      'margins', 'suppliers', 'group finance', 'shared definitions',
      'overdue', 'late', 'lateness', 'ap', 'payable', 'payables', 'accounts payable',
      'supplier', 'vendor', 'vendors',
      'po', 'purchase order', 'purchase orders', 'order', 'orders',
      'ageing', 'aging', 'aged', 'fx', 'currency', 'currencies', 'exchange rate',
    ]),
    action: Object.freeze({ label: 'Find a rule', href: '#/admin/admin-rules' }),
    secondaryAction: Object.freeze({ label: 'Admin Settings', href: '#/admin/admin-settings' }),
    availability: 'available',
    availabilityLabel: 'Available',
  }),
  Object.freeze({
    id: 'data-coverage',
    title: 'Data & coverage',
    roles: Object.freeze(['DASH_Technical', 'DASH_Admin']),
    task: 'Check what data arrived, what is missing and which feeds need attention.',
    subsections: Object.freeze([
      'Company coverage',
      'Data feeds',
      'Run history',
      'Validation issues',
      'Publication controls',
    ]),
    keywords: Object.freeze([
      'data & coverage', 'data and coverage', 'data coverage', 'feeds', 'data feeds',
      'run history', 'runs', 'validation issues', 'publication controls', 'publication',
      'coverage', 'loads', 'source health', 'missing data', 'freshness', 'sap', 'tables',
    ]),
    note: 'Opens Data Feeds today. The separate company coverage screen is not available yet.',
    action: Object.freeze({ label: 'Check data feeds', href: '#/admin/data-feeds' }),
    availability: 'available',
    availabilityLabel: 'Available',
  }),
  Object.freeze({
    id: 'people-access',
    title: 'People & access',
    roles: Object.freeze(['DASH_Admin']),
    task: 'Check who can sign in, their dashboard role and which companies they can see.',
    subsections: Object.freeze([
      'Users',
      'Roles',
      'Company access',
      'Downloads',
      'Personal information',
    ]),
    keywords: Object.freeze([
      'people & access', 'people and access', 'people', 'users', 'user access',
      'roles', 'company access', 'grants', 'downloads', 'personal information',
      'permissions', 'access',
    ]),
    note: 'Users, roles and company access are available here. Downloads and personal information stay in Preferences.',
    action: Object.freeze({ label: 'Review access', href: '#/admin/users-access' }),
    availability: 'available',
    availabilityLabel: 'Available',
  }),
  Object.freeze({
    id: 'changes-review',
    title: 'Changes to review',
    roles: Object.freeze(['DASH_Admin']),
    task: 'Compare proposed rule changes and record an independent review decision.',
    subsections: Object.freeze([
      'My drafts',
      'Awaiting me',
      'Returned',
      'Approved',
      'Awaiting publication',
      'Failed',
    ]),
    keywords: Object.freeze([
      'changes to review', 'change requests', 'review', 'approval', 'approvals',
      'approve', 'drafts', 'my drafts', 'awaiting me', 'returned', 'approved',
      'awaiting publication', 'failed',
    ]),
    note: 'No review or approval workflow exists yet, so there are no drafts, decisions or approvals to show.',
    action: null,
    availability: 'unavailable',
    availabilityLabel: 'Not available yet',
    unavailableDetail: 'Nothing can be submitted, returned or approved until the review workflow is available.',
  }),
  Object.freeze({
    id: 'history-recovery',
    title: 'History & recovery',
    roles: Object.freeze(['DASH_Admin']),
    task: 'Trace published versions and plan a safe recovery without deleting history.',
    subsections: Object.freeze([
      'Rule history',
      'Snapshots',
      'Publication logs',
      'Restore plan',
      'Retention and diagnostics',
    ]),
    keywords: Object.freeze([
      'history & recovery', 'history and recovery', 'history', 'recovery',
      'rule history', 'snapshots', 'publication logs', 'restore plan', 'retention',
      'diagnostics', 'versions', 'undo', 'restore', 'rollback', 'revert',
    ]),
    note: 'Opens Snapshots for published versions. Rule history and restore planning are not available yet.',
    action: Object.freeze({ label: 'View snapshots', href: '#/admin/snapshots' }),
    availability: 'available',
    availabilityLabel: 'Available',
  }),
  Object.freeze({
    id: 'display-defaults',
    title: 'Display & defaults',
    roles: Object.freeze(['DASH_Admin']),
    task: 'Choose how numbers, dates and reports open for your own view.',
    subsections: Object.freeze([
      'My numbers',
      'Dates and language',
      'Opening view',
      'Accessibility',
      'Workspace defaults',
    ]),
    keywords: Object.freeze([
      'display & defaults', 'display and defaults', 'display', 'defaults',
      'my numbers', 'dates and language', 'opening view', 'accessibility',
      'workspace defaults', 'decimals', 'decimal', 'number format', 'numbers',
      'currency', 'fx', 'formats', 'personal preferences', 'preferences',
    ]),
    note: 'Changes only your personal preferences. Workspace defaults are changed in the rules section.',
    action: Object.freeze({ label: 'Open preferences', href: '#/settings/appearance' }),
    availability: 'available',
    availabilityLabel: 'Available',
  }),
]);

// Approved search synonyms (04-Experience.md "Home"): each everyday word maps
// to one shared concept so either side of the pair finds the same cards.
const SYNONYM_CONCEPTS = new Map([
  ['overdue', 'overdue'], ['late', 'overdue'], ['lateness', 'overdue'],
  ['ap', 'payable'], ['payable', 'payable'], ['payables', 'payable'],
  ['supplier', 'supplier'], ['suppliers', 'supplier'], ['vendor', 'supplier'], ['vendors', 'supplier'],
  ['po', 'order'], ['order', 'order'], ['orders', 'order'],
  ['ageing', 'ageing'], ['aging', 'ageing'], ['aged', 'ageing'],
  ['fx', 'currency'], ['currency', 'currency'], ['currencies', 'currency'],
  ['display', 'display'], ['decimals', 'display'], ['decimal', 'display'],
  ['recovery', 'recovery'], ['undo', 'recovery'], ['restore', 'recovery'],
  ['rollback', 'recovery'], ['revert', 'recovery'],
]);

// Lower-case, strip accents and collapse punctuation so "Finance & Payables"
// and "finance payables" search the same way.
export function normalizeAdminSearch(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokensWithConcepts(text) {
  const tokens = new Set();
  for (const token of normalizeAdminSearch(text).split(' ').filter(Boolean)) {
    tokens.add(token);
    const concept = SYNONYM_CONCEPTS.get(token);
    if (concept) tokens.add(concept);
  }
  return tokens;
}

function tokenMatches(queryToken, candidateTokens) {
  if (candidateTokens.has(queryToken)) return true;
  const concept = SYNONYM_CONCEPTS.get(queryToken);
  if (concept && candidateTokens.has(concept)) return true;
  // Prefix matching only from three letters: short words like AP/PO/FX must
  // match exactly instead of hitting unrelated words such as "appearance".
  if (queryToken.length >= 3) {
    for (const token of candidateTokens) {
      if (token.startsWith(queryToken)) return true;
    }
  }
  return false;
}

function matchesText(text, normalizedQuery) {
  const normalized = normalizeAdminSearch(text);
  if (!normalized || !normalizedQuery) return false;
  const candidateTokens = tokensWithConcepts(normalized);
  return normalizedQuery.split(' ').every((token) => tokenMatches(token, candidateTokens));
}

function cardSearchText(card) {
  return [
    card.title,
    card.task,
    card.note ?? '',
    card.availabilityLabel ?? '',
    card.action?.label ?? '',
    card.secondaryAction?.label ?? '',
    ...card.subsections,
    ...card.keywords,
  ].join(' ');
}

// Role-appropriate placeholder for the landing search. Admins take precedence
// when a user holds both Admin and Technical roles.
export function adminHomeSearchPlaceholder(roles) {
  if (!Array.isArray(roles)) return '';
  if (roles.includes('DASH_Admin')) return 'Try access, ageing or a rule name';
  if (roles.includes('DASH_Technical')) return 'Try feeds or run history';
  return '';
}

// Authorized cards in approved order. Unknown or missing roles see nothing.
export function adminHomeCards(roles) {
  if (!Array.isArray(roles)) return [];
  return ADMIN_HOME_CARDS.filter((card) => card.roles.some((role) => roles.includes(role)));
}

// Authorized search results only. Each result keeps its matched subsections so
// the page can explain why it matched; restricted cards are filtered out before
// any text is compared.
export function searchAdminHome(query, roles) {
  const normalizedQuery = normalizeAdminSearch(query);
  if (!normalizedQuery) return [];
  return adminHomeCards(roles)
    .filter((card) => matchesText(cardSearchText(card), normalizedQuery))
    .map((card) => ({
      id: card.id,
      title: card.title,
      task: card.task,
      note: card.note ?? null,
      // The search result keeps the card's own destination and action label.
      href: card.action?.href ?? null,
      actionLabel: card.action?.label ?? null,
      secondaryHref: card.secondaryAction?.href ?? null,
      secondaryLabel: card.secondaryAction?.label ?? null,
      availability: card.availability,
      availabilityLabel: card.availabilityLabel,
      matchedSubsections: card.subsections.filter((subsection) => matchesText(subsection, normalizedQuery)),
    }));
}

// Steps a result index for ArrowUp/ArrowDown/Home/End without wrapping past
// the ends; an empty result list stays at -1.
export function stepSearchIndex(current, key, count) {
  if (!Number.isInteger(count) || count <= 0) return -1;
  const base = Number.isInteger(current) && current >= 0 && current < count ? current : -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return base < 0 ? 0 : Math.min(count - 1, base + 1);
  if (key === 'ArrowUp') return base < 0 ? count - 1 : Math.max(0, base - 1);
  return base;
}
