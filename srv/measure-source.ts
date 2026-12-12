// Version numbers are counted per measure, so rows are only a measure's own if their source says so. The source
// of an entity is either a table that holds several measures and has a `measure` column, which the entity must
// keep so reads and exports can filter on it, or a view made for one measure, marked `@jod.measure: '<name>'`
// next to its definition (db/mart.cds). Anything else could return another measure's rows under the same
// company and version, so it is refused.
import cds from '@sap/cds';

// The name of the table or view an entity reads, when it is a plain projection of one.
export const sourceOf = (entity: any): string =>
  entity?.query?.SELECT?.from?.ref?.length === 1 ? entity.query.SELECT.from.ref[0] : entity?.name;

// Whether the entity's rows must also be filtered by measure; throws if they cannot be shown to be the measure's.
export function needsMeasureFilter(entity: any, measure: string): boolean {
  const name = sourceOf(entity);
  const source = (cds as any).model?.definitions?.[name];
  if (!source) throw new Error(`${entity?.name ?? 'The entity'} reads ${name}, which is not in the model`);
  if (source.elements?.measure) {
    if (!entity.elements?.measure) throw new Error(`${entity.name} must keep the measure column of ${name}`);
    return true;
  }
  if (source['@jod.measure'] !== measure) {
    throw new Error(`${entity.name} reads ${name}, which is not marked @jod.measure: '${measure}'`);
  }
  return false;
}