// The app with synthetic data and one signed-in user, for the browser test.
import { createServer } from 'node:http';
import { grant, publishSynthetic, startServer } from '../test/server.js';

const { db } = await startServer({ demo: { roles: ['DASH_Viewer'] } }, { port: 4321, files: true });
await publishSynthetic(db);
await grant(db, 'demo', 'S001', 'S002');
// The test publishes a newer version through this, as a load would, while a view is open.
createServer(async (_request, response) => {
  await publishSynthetic(db);
  response.end('published');
}).listen(4322);
process.stdout.write('ready\n');