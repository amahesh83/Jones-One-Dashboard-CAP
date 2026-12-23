// AUD-22: data answers must not be kept by a browser or a proxy (a shared PC would show them to the next person).
// The router sets the other security headers (approuter/xs-app.json); it cannot set this one for a destination.
import cds from '@sap/cds';

let installed = false;
// Ahead of sign-in, so that a refusal is not kept either.
export function installNoStore(): void {
  if (installed) return;
  installed = true;
  (cds as any).middlewares.add((_req: any, res: any, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store, private');
    next();
  }, { before: 'auth' });
}
