// What every read of EUR figures is held to (decisions 37 and 38): the administrator's rate type, read on every request,
// and a version whose EUR figures passed their checks. A view of EUR rows ends in `Eur` and has a `rate_type` column.
import cds from '@sap/cds';
import type { RateType } from './group-currency.ts';
import { settingValue } from './admin-settings.ts';
import { refuse } from './scope.ts';

export const isEurView = (name: unknown): boolean => String(name ?? '').endsWith('Eur');

export const rateType = async (db: any): Promise<RateType> =>
  (await settingValue(db, 'currency.eur_rate_type')) as RateType;

/** A page says which type it shows. Another one by now is refused, so that two types are never mixed. */
export function checkRateType(expected: unknown, current: RateType): void {
  if (expected === undefined || expected === null || expected === '' || expected === current) return;
  refuse(409, `The EUR rate type was changed to ${current}. Figures were refreshed.`, 'RateTypeChanged');
}

/** `ready` or `incomplete`. A version built without EUR, or one whose check failed, gives no EUR figure at all. */
export async function eurState(db: any, measure: string, version: number, rate_type: RateType): Promise<string> {
  const [status] = await db.run((cds as any).ql.SELECT.from('jod.mart.EurStatus').where({ measure, version, rate_type }));
  if (!status) refuse(424, 'EUR is available after the next load', 'EurNotAvailable');
  if (status.state === 'failed') refuse(424, 'EUR is held back: a check failed', 'EurHeldBack');
  return status.state;
}

/** Whether EUR was asked for: `currency_view` is `EUR` or left empty. */
export function eurAsked(currency_view: unknown): boolean {
  if (currency_view === undefined || currency_view === null || currency_view === '') return false;
  if (currency_view !== 'EUR') refuse(400, 'currency_view is EUR or left out');
  return true;
}
