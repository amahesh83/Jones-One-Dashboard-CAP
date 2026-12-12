// Runs when the app starts (cds-serve). Reads every person's role from the app access table (step 2.4).
import cds from '@sap/cds';
import { installAccess } from './access.ts';
import { installQueryOptionGuard } from './query-options.ts';

(cds as any).on('bootstrap', () => {
  installAccess();
  installQueryOptionGuard();
});
