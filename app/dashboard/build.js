// Builds the screen. Every folder under app/dashboard/pages/ is a page: it needs an index.jsx whose default
// export is { id, title, Page }. A new page adds a folder and edits no shared file.
import { readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = fileURLToPath(new URL('./', import.meta.url));
const pages = readdirSync(`${here}pages`, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(`${here}pages/${entry.name}/index.jsx`))
  .map((entry) => entry.name).sort();

const contents = [
  ...pages.map((name, i) => `import page${i} from './pages/${name}/index.jsx';`),
  `import { start } from './main.jsx';`,
  `start([${pages.map((_, i) => `page${i}`).join(', ')}]);`,
].join('\n');

await build({
  stdin: { contents, resolveDir: here, loader: 'jsx', sourcefile: 'entry.jsx' },
  bundle: true, minify: true, jsx: 'automatic', outfile: `${here}dist/main.js`, logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
});
process.stdout.write(`built ${pages.length} page(s): ${pages.join(', ')}\n`);