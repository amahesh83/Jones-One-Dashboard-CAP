// The app with synthetic data and one signed-in user, for the browser test.
import { createServer } from 'node:http';
import { grant, publishSynthetic, startServer } from '../test/server.js';

const port = Number(process.env.JOD_E2E_PORT || 4321);
if (!Number.isInteger(port) || port < 1 || port > 65435) {
  throw new Error(`JOD_E2E_PORT must be a port number no higher than 65435, got "${process.env.JOD_E2E_PORT}"`);
}
// The default stays 4322. A custom port puts the helper 100 above it, so adjacent
// worktree ports (for example 4391 and 4392) cannot land on each other's helper.
const helperPort = Number(process.env.JOD_E2E_HELPER_PORT || (port === 4321 ? 4322 : port + 100));
if (!Number.isInteger(helperPort) || helperPort < 1 || helperPort > 65535) {
  throw new Error(`JOD_E2E_HELPER_PORT must be a port number, got "${process.env.JOD_E2E_HELPER_PORT}"`);
}

const { db } = await startServer({ demo: { roles: ['DASH_Viewer'] } }, { port, files: true });
await publishSynthetic(db);
await grant(db, 'demo', 'S001', 'S002');
// The test publishes a newer version through this, as a load would, while a view is open.
createServer(async (_request, response) => {
  await publishSynthetic(db);
  response.end('published');
}).listen(helperPort);
process.stdout.write('ready\n');
