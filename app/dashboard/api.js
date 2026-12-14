// Calls to the service, shared by the screen's pages.
export async function request(url) {
  const response = await fetch(url);
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
    status: response.status, code: body.error?.code,
  });
}
export const json = async (url) => (await request(url)).json();

// Fetch a same-origin CSRF token before calling a protected OData action.
export async function actionWithCsrf(serviceUrl, actionUrl, payload) {
  const tokenResponse = await fetch(serviceUrl, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { 'X-CSRF-Token': 'Fetch' },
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
  });
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
    status: response.status, code: body.error?.code,
  });
}

// An OData string literal, safe inside a URL.
export const text = (value) => `'${encodeURIComponent(value.replaceAll("'", "''"))}'`;

// The date range as function parameters; none when no range was chosen.
export const dated = (view) => (view.from && view.to ? `,date_from=${view.from},date_to=${view.to}` : '');

// Saves a response as a file.
export async function save(response, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}
