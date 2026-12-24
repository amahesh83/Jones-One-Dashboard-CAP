// AUD-45 and AUD-46: who is signed in and which deployment this is, as myAccess() gives them.
// Nothing here is stored in the browser.
const ROLE_WORDS = [['DASH_Admin', 'Admin'], ['DASH_Technical', 'Technical'], ['DASH_Analyst', 'Analyst'], ['DASH_Viewer', 'Viewer']];

const textOf = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function identityFrom(mine) {
  const displayName = textOf(mine?.displayName);
  return {
    environment: textOf(mine?.environment),
    // The sign-in address is shown only when the sign-in gives no name.
    shownName: displayName ?? textOf(mine?.signInName),
    role: ROLE_WORDS.find(([role]) => Array.isArray(mine?.roles) && mine.roles.includes(role))?.[1] ?? null,
  };
}
