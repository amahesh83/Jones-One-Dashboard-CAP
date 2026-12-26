// Hash routing for the dashboard shell (docs/screens/ui-revamp-v2.md 3.3).
// Pure functions only: no React and no window access at module load, so unit
// tests can import this file in Node. The company scope is never part of a
// route or a hash; it stays in shell state.

const decode = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

// Legacy admin route ids kept so old links resolve to the canonical page id.
export const ADMIN_ROUTE_ALIASES = {
  'settings-admin': 'admin-settings',
};

export function canonicalAdminId(id) {
  return typeof id === 'string' && Object.hasOwn(ADMIN_ROUTE_ALIASES, id)
    ? ADMIN_ROUTE_ALIASES[id]
    : id;
}

const idOf = (value) => (value && typeof value === 'object' ? value.id : value);

export function parseHash(hash) {
  const raw = String(hash ?? '');
  // The skip link points at the main content landmark, not at a screen.
  if (raw === '#main-content') return { name: 'skip' };

  const queryAt = raw.indexOf('?');
  const path = queryAt === -1 ? raw : raw.slice(0, queryAt);
  const queryText = queryAt === -1 ? '' : raw.slice(queryAt + 1);
  const slicePair = queryText.split('&').find((pair) => pair.startsWith('slice='));
  const sliceText = slicePair ? slicePair.slice('slice='.length) : '';
  // An empty ?slice= is the same as no slice: buildHash drops an empty slice,
  // so parsing it back as '' would lose the round trip.
  const slice = sliceText ? decode(sliceText) : null;
  const withoutHash = path.replace(/^#/, '');
  let segments;
  if (withoutHash === '' || withoutHash === '/') {
    segments = [];
  } else {
    const parts = withoutHash.split('/');
    // Drop only the empty segment from the leading slash. Any other empty
    // segment (#/report//rows, a trailing slash) is a malformed route.
    if (parts[0] === '') parts.shift();
    if (parts.some((part) => part === '')) return { name: 'notFound' };
    segments = parts.map(decode);
  }

  if (!segments.length) return { name: 'home' };

  const [head, tail, extra] = segments;
  switch (head) {
    case 'home':
      return segments.length === 1 ? { name: 'home' } : { name: 'notFound' };
    // The address the new Home was previewed at; it is the default Home now.
    case 'home-next':
      return segments.length === 1 ? { name: 'home' } : { name: 'notFound' };
    // The previous Home, kept reachable at its own address.
    case 'home-classic':
      return segments.length === 1 ? { name: 'home-classic' } : { name: 'notFound' };
    case 'needs':
      return segments.length === 1 ? { name: 'needs' } : { name: 'notFound' };
    case 'reports':
      return segments.length === 1 ? { name: 'reports' } : { name: 'notFound' };
    case 'compare':
      return segments.length === 1 ? { name: 'compare' } : { name: 'notFound' };
    case 'favourites':
      return segments.length === 1 ? { name: 'favourites' } : { name: 'notFound' };
    case 'downloads':
      return segments.length === 1 ? { name: 'downloads' } : { name: 'notFound' };
    case 'information':
      return segments.length === 1 ? { name: 'information' } : { name: 'notFound' };
    case 'settings': {
      // Section 3.3 names exactly these four settings sections; anything
      // else is not a settings route.
      const sections = ['appearance', 'access', 'companies', 'notifications'];
      if (segments.length > 2 || (tail !== undefined && !sections.includes(tail))) {
        return { name: 'notFound' };
      }
      return { name: 'settings', section: tail ?? null };
    }
    case 'area':
      return tail && segments.length === 2 ? { name: 'area', id: tail } : { name: 'notFound' };
    case 'report': {
      if (!tail || segments.length > 3) return { name: 'notFound' };
      // Section 3.3 lists only the rows/exports report tabs; any other
      // suffix is not a report route. Extra segments are not either.
      if (extra !== undefined && extra !== 'rows' && extra !== 'exports') {
        return { name: 'notFound' };
      }
      return {
        name: 'report',
        id: tail,
        tab: extra ?? null,
        slice,
      };
    }
    case 'admin':
      if (segments.length > 2) return { name: 'notFound' };
      return { name: 'admin', id: canonicalAdminId(tail) ?? null };
    case 'upcoming':
      return tail && segments.length === 2 ? { name: 'upcoming', id: tail } : { name: 'notFound' };
    default:
      return { name: 'notFound' };
  }
}

export function buildHash(route) {
  if (!route || typeof route !== 'object') return '#/home';
  switch (route.name) {
    case 'home':
      return '#/home';
    // Kept only so an older caller still lands on the new Home.
    case 'home-next':
      return '#/home-next';
    case 'home-classic':
      return '#/home-classic';
    case 'needs':
      return '#/needs';
    case 'reports':
      return '#/reports';
    case 'compare':
      return '#/compare';
    case 'favourites':
      return '#/favourites';
    case 'downloads':
      return '#/downloads';
    case 'information':
      return '#/information';
    case 'settings':
      return route.section ? `#/settings/${encodeURIComponent(route.section)}` : '#/settings';
    case 'area':
      return `#/area/${encodeURIComponent(route.id ?? '')}`;
    case 'report': {
      const tab = route.tab ? `/${encodeURIComponent(route.tab)}` : '';
      const slice = route.slice ? `?slice=${encodeURIComponent(route.slice)}` : '';
      return `#/report/${encodeURIComponent(route.id ?? '')}${tab}${slice}`;
    }
    case 'admin':
      return route.id ? `#/admin/${encodeURIComponent(canonicalAdminId(route.id))}` : '#/admin';
    case 'upcoming':
      return `#/upcoming/${encodeURIComponent(route.id ?? '')}`;
    default:
      return '#/not-found';
  }
}

// A registered page: admin pages live under #/admin, everything else
// (reports and the interim reference pages) under #/report.
export function hashForPage(page) {
  const id = idOf(page);
  if (page && typeof page === 'object' && page.kind === 'admin') {
    return `#/admin/${encodeURIComponent(id ?? '')}`;
  }
  return `#/report/${encodeURIComponent(id ?? '')}`;
}

export function hashForArea(area) {
  return `#/area/${encodeURIComponent(idOf(area) ?? '')}`;
}

export function hashForUpcoming(entry) {
  return `#/upcoming/${encodeURIComponent(idOf(entry) ?? '')}`;
}
