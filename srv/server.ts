// Runs when the app starts (cds-serve). Reads every person's role from the app access table (step 2.4).
import cds from '@sap/cds';
import { installAccess } from './access.ts';
import { bootstrapAdmins } from './bootstrap.ts';
import { installQueryOptionGuard } from './query-options.ts';

(cds as any).on('bootstrap', () => {
  installAccess();
  installQueryOptionGuard();
});

// Before the first request: with no enabled admin, make the named admins of `jod.admins` the first ones (decision 29).
// Runs in every mode and does nothing once an admin exists. A failure is logged and leaves the app closed, not open.
(cds as any).on('served', async () => {
  try {
    await bootstrapAdmins();
  } catch (error) {
    (cds as any).log('access').error('Bootstrap of the first admins failed', error);
  }
});
