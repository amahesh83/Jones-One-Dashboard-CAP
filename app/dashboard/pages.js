// The pages of the screen: every folder under pages/ that has an index.jsx, by name.
import { existsSync, readdirSync } from 'node:fs';

export const pageFolders = (dir) => readdirSync(dir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(`${dir}/${entry.name}/index.jsx`))
  .map((entry) => entry.name).sort();