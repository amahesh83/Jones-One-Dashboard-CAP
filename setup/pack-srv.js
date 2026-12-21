// `cds build --production` packages only srv/ into gen/srv/srv. srv/run-service.ts imports ../load/*.ts,
// and load/run-now.ts imports ../srv/*.ts, so the runtime part of load/ must sit next to gen/srv/srv
// or jod-srv dies on start with ERR_MODULE_NOT_FOUND. Run after `cds build`: `node setup/pack-srv.js [gen/srv]`.
// Not shipped: *.d.ts (types only) and the synthetic fixtures (load/synthetic*, tests only).
import { cpSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const target = process.argv[2] ? new URL(`${process.argv[2].replace(/\/?$/, '/')}`, `file://${process.cwd()}/`) : new URL('gen/srv/', root);

if (!existsSync(new URL('srv/', target))) throw new Error(`No cds build output at ${fileURLToPath(target)}: run \`cds build --production\` first`);

const out = new URL('load/', target);
rmSync(out, { recursive: true, force: true });
cpSync(new URL('load/', root), out, {
  recursive: true,
  filter: (src) => !/\.d\.ts$/.test(src) && !/\/load\/synthetic(\.ts|\/.*)?$/.test(src.replaceAll('\\', '/')),
});
console.log(`packed load/ into ${fileURLToPath(out)}`);
