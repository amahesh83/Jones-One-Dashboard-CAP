import cds from '@sap/cds';
import { CURRENCY_POLICY, measureInfo } from './admin-information.ts';

export default class InformationService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('measures', () => measureInfo((cds as any).db));
    (this as any).on('currencyPolicy', () => CURRENCY_POLICY);
    return super.init();
  }
}
