// AUD-12 and AUD-13: a report stylesheet with an unclosed block silently traps
// every later rule inside it, so every page stylesheet must balance its braces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';

const pages = new URL('../app/dashboard/pages/', import.meta.url);
const styled = readdirSync(pages).filter((name) => existsSync(new URL(`${name}/styles.js`, pages)));

// The depth after the last character, or -1 as soon as a block closes unopened.
function openBlocks(css) {
  let depth = 0;
  for (const character of css.replace(/\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'/g, '')) {
    if (character === '{') depth += 1;
    if (character === '}') depth -= 1;
    if (depth < 0) return -1;
  }
  return depth;
}

test('the block counter sees an unclosed block and a stray closing brace', () => {
  assert.equal(openBlocks('@media (max-width: 1px) { .a { b: c; }'), 1);
  assert.equal(openBlocks('.a { b: c; } }'), -1);
  assert.equal(openBlocks('.a::after { content: "{"; } /* } */'), 0);
});

test('every report stylesheet closes each block it opens', async () => {
  assert.ok(styled.length > 10, 'the report stylesheets were found');
  for (const name of styled) {
    const { default: css } = await import(new URL(`${name}/styles.js`, pages));
    assert.equal(openBlocks(css), 0, `pages/${name}/styles.js has unbalanced braces`);
  }
});
