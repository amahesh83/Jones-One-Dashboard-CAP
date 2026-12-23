// The columns searched for a role without the names permission (AUD-20) are CAP's own search columns less the
// names, on every entity that has a name column. A column too many is a row one role finds and another does not.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createRequire } from 'node:module';
import cds from '@sap/cds';
import { searchedColumns } from '../srv/scoped-service.ts';
import { startServer } from './server.js';

const { computeColumnsToBeSearched } = createRequire(import.meta.url)('@cap-js/db-service/lib/search.js');
const { stop } = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
after(stop);

const named = Object.values(cds.model.definitions).filter((entity) => entity.kind === 'entity'
  && Object.values(entity.elements ?? {}).some((element) => element['@jod.name']));

test('every entity with a name column is searched in CAP\'s own columns, less the names', () => {
  assert.ok(named.length >= 10, `only ${named.length} entities found`);
  for (const entity of named) {
    const caps = computeColumnsToBeSearched({ SELECT: {} }, entity).map((column) => column.ref.join('.'))
      .filter((name) => !entity.elements[name]['@jod.name']);
    assert.deepEqual([...searchedColumns(entity)].sort(), caps.sort(), entity.name);
  }
});
