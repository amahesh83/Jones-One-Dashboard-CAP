// The app with synthetic data and one signed-in user, for the browser test.
import { grant, publishSynthetic, startServer } from '../test/server.js';

const { db } = await startServer({ demo: { roles: ['DASH_Viewer'] } }, { port: 4321, files: true });
await publishSynthetic(db);
await grant(db, 'demo', 'S001', 'S002');
process.stdout.write('ready\n');