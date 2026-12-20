// Calls to the service, shared by the screen's pages.
// Reads stay relative to the same origin; nothing here holds credentials or
// retries a protected write. Pass { signal } to cancel superseded reads.
export async function request(url, options = {}) {
  const response = await fetch(url, options);
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
    status: response.status, code: body.error?.code,
  });
}
export const json = async (url, options = {}) => (await request(url, options)).json();

// Fetch a same-origin CSRF token before calling a protected OData action.
export async function actionWithCsrf(serviceUrl, actionUrl, payload, options = {}) {
  const tokenResponse = await fetch(serviceUrl, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { 'X-CSRF-Token': 'Fetch' },
    signal: options.signal,
  });
  if (!tokenResponse.ok) {
    const body = await tokenResponse.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `CSRF token request failed (${tokenResponse.status})`), {
      status: tokenResponse.status, code: body.error?.code,
    });
  }
  const token = tokenResponse.headers.get('x-csrf-token');
  if (!token) throw new Error('The service did not return a CSRF token. No setting change was sent.');

  const response = await fetch(actionUrl, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
    status: response.status, code: body.error?.code,
  });
}

// An OData string literal, safe inside a URL.
export const text = (value) => `'${encodeURIComponent(String(value).replaceAll("'", "''"))}'`;

// The date range as function parameters; none when no range was chosen.
// Both bounds or neither: a half range is never sent.
export const dated = (view, { dateFrom = 'date_from', dateTo = 'date_to' } = {}) =>
  (view?.from && view?.to ? `,${dateFrom}=${encodeURIComponent(view.from)},${dateTo}=${encodeURIComponent(view.to)}` : '');

// The version pin parameter for dependent reads and exports; empty when unpinned.
export const versioned = (version) => (version === undefined || version === null || version === ''
  ? '' : `expected_version=${encodeURIComponent(String(version))}`);

// One request gate per view/panel: starting a new read aborts the previous one
// and returns a monotonically increasing token, so a slow old response can be
// discarded (isCurrent) even if the browser could not abort it.
export function createRequestGate() {
  let current = 0;
  let controller = null;
  return {
    begin() {
      controller?.abort();
      controller = new globalThis.AbortController();
      current += 1;
      return { token: current, signal: controller.signal };
    },
    isCurrent(token) {
      return token === current;
    },
    cancel() {
      controller?.abort();
      controller = null;
      current += 1;
    },
    current() {
      return current;
    },
  };
}

// Saves a response as a file.
export async function save(response, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}
