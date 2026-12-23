// AUD-44: the signed-in person's initials, from givenName and familyName, with
// displayName (first name first) only when one of those is missing. Null when
// the access answer names nobody, so the shell shows a person icon: placeholder
// letters would read as somebody else. Only the letters are kept.
const letter = (value) => (typeof value === 'string' ? value.match(/\p{L}/u)?.[0] ?? '' : '');

export function initialsFrom(mine) {
  let first = letter(mine?.givenName);
  let last = letter(mine?.familyName);
  if ((!first || !last) && typeof mine?.displayName === 'string') {
    const words = mine.displayName.split(/\s+/).filter((word) => /^\p{L}/u.test(word));
    if (words.length) {
      first = letter(words[0]);
      last = words.length > 1 ? letter(words[words.length - 1]) : '';
    }
  }
  return (first + last).toUpperCase() || null;
}
