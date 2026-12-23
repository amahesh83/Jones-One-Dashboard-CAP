// AUD-62: an ended session is asked to sign in again, never told it has no access.
export const SIGN_IN_TITLE = 'Sign-in required';
export const SIGN_IN_TEXT = 'Your session has expired. Sign in again to see this report. No values are shown.';

// A full page load, so the sign-in in front of the app runs again.
export function signInAgain() {
  const url = new URL(globalThis.location.href);
  url.searchParams.set('_auth', String(Date.now()));
  globalThis.location.replace(url.toString());
}
