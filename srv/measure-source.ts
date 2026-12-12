// Version numbers are counted per measure, so rows are only a measure's own if their source says so. The source
// of an entity is either a table that holds several measures and has a `measure` column, which the entity must
// keep so reads and exports can filter on it, or a view made for one measure, marked `@jod.measure: '<name>'`
// next to its definition (db/mart.cds). Anything else could return another measure's rows under the same
// company and version, so it is refused.
//
// The columns the rules filter on (company_code, version and, for a shared table, measure) must be the source's
// own columns, passed through under the same name: a projection that derives, renames or casts one of them
// would make the filter test something other than what the source holds.
import cds from '@sap/cds';

const SCOPE_COLUMNS = ['company_code', 'version'];

// The projection of an entity, when it reads one source plainly; undefined for a table or view of its own.
const projection = (entity: any) => entity?.query?.SELECT;

// The name of the table or view an entity reads, when it is a plain projection of one.
export function sourceOf(entity: any): string {
  const select = projection(entity);
  if (!select) return entity?.name;
  const from = select.from;
  if (from?.ref?.length !== 1 || typeof from.ref[0] !== 'string' || from.as) {
    throw new Error(`${entity.name} is not a plain projection of one table or view`);
  }
  return from.ref[0];
}

// Whether the projection hands `name` through from its source untouched. With `*` and no column of that name
// it does; a column of that name must be the source's own element, under the same name, and nothing else.
function passesThrough(entity: any, name: string): boolean {
  const select = projection(entity);
  if (!select) return true;
  const element = entity.elements?.[name];
  if (element?.value || element?.virtual || element?.isAssociation) return false;
  const columns: any[] = Array.isArray(select.columns) ? select.columns : ['*'];
  const named = columns.filter((column) => column !== '*' && (column.as ?? column.ref?.[column.ref.length - 1]) === name);
  if (!named.length) return columns.includes('*') && !(select.excluding ?? []).includes(name);
  return named.length === 1 && Object.keys(named[0]).every((key) => key === 'ref' || key === 'as')
    && named[0].ref?.length === 1 && named[0].ref[0] === name;
}

// The measure each service was registered with (scoped-service.ts), so the export uses the one its screen does.
const bound = new Map<string, string>();
export const bindMeasure = (service: string, measure: string): void => { bound.set(service, measure); };
export const boundMeasure = (entityName: string): string | undefined => bound.get(entityName.slice(0, entityName.lastIndexOf('.')));

// A column that looks like a name and is not marked `@jod.name` would be shown to every role.
export const unmarkedName = (elements: Record<string, any>, names: string[]): string | undefined =>
  names.find((name) => /name/i.test(name) && !elements[name]['@jod.name'] && !elements[name].isAssociation);

// Whether the entity's rows must also be filtered by measure; throws if they cannot be shown to be the measure's.
export function needsMeasureFilter(entity: any, measure: string): boolean {
  // One measure for the screen and the file: an export annotation may not name another than the service's.
  const exported = entity?.['@jod.export.measure'];
  if (exported && exported !== measure) {
    throw new Error(`${entity.name ?? 'The entity'} is annotated for '${exported}' on a service registered for '${measure}'`);
  }
  const name = sourceOf(entity);
  const source = (cds as any).model?.definitions?.[name];
  if (!source) throw new Error(`${entity?.name ?? 'The entity'} reads ${name}, which is not in the model`);
  const shared = !!source.elements?.measure;
  if (shared) {
    if (!entity.elements?.measure) throw new Error(`${entity.name} must keep the measure column of ${name}`);
  } else if (source['@jod.measure'] !== measure) {
    throw new Error(`${entity.name} reads ${name}, which is not marked @jod.measure: '${measure}'`);
  }
  for (const column of shared ? ['measure', ...SCOPE_COLUMNS] : SCOPE_COLUMNS) {
    if (!passesThrough(entity, column)) {
      throw new Error(`${entity.name} must pass ${column} through from ${name} unchanged, not derive or rename it`);
    }
  }
  return shared;
}