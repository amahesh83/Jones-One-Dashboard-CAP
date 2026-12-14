// Builds the screen. Every folder under app/dashboard/pages/ is a page: it needs an index.jsx whose default
// export is { id, title, Page }. A new page adds a folder and edits no shared file.
import { fileURLToPath } from 'node:url';
import { copyFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { pageFolders } from './pages.js';

const here = fileURLToPath(new URL('./', import.meta.url));
const resources = fileURLToPath(new URL('../../approuter/resources/', import.meta.url));
const pages = pageFolders(`${here}pages`);

const contents = [
  ...pages.map((name, i) => `import page${i} from './pages/${name}/index.jsx';`),
  `import { start } from './main.jsx';`,
  `start([${pages.map((_, i) => `page${i}`).join(', ')}]);`,
].join('\n');

await build({
  stdin: { contents, resolveDir: here, loader: 'jsx', sourcefile: 'entry.jsx' },
  bundle: true, minify: true, jsx: 'automatic', outfile: `${here}dist/main.js`, logLevel: 'warning',
  banner: { js: '/* eslint-disable */' },
  define: { 'process.env.NODE_ENV': '"production"' },
});
await mkdir(resources, { recursive: true });
await mkdir(`${resources}dist/`, { recursive: true });
await Promise.all([
  copyFile(`${here}index.html`, `${resources}index.html`),
  copyFile(`${here}styles.css`, `${resources}styles.css`),
  copyFile(`${here}dist/main.js`, `${resources}dist/main.js`),
]);
process.stdout.write(`built ${pages.length} page(s): ${pages.join(', ')}\n`);
