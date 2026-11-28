import type { PluginCatalogDeclaration } from './types.js';
import { arrayOf, fail, objectOf, rejectUnknown, stringOf } from './manifest-fields.js';
const CATALOG_KEYS = ['id', 'projectionTarget'];
export function catalogsOf(value: unknown): readonly PluginCatalogDeclaration[] {
  if (value === undefined) {
    return Object.freeze([]);
  }
  const catalogs = arrayOf(value, 'toposPlugin.declares.catalogs').map((item, index) => {
    const name = `toposPlugin.declares.catalogs[${index}]`;
    const raw = objectOf(item, name);
    rejectUnknown(raw, CATALOG_KEYS, name);
    return Object.freeze({
      id: stringOf(raw.id, `${name}.id`),
      ...(raw.projectionTarget === undefined
        ? {}
        : { projectionTarget: stringOf(raw.projectionTarget, `${name}.projectionTarget`) }),
    });
  });
  if (new Set(catalogs.map(({ id }) => id)).size !== catalogs.length) {
    return fail('toposPlugin.declares.catalogs 的 id 不得重复。');
  }
  return Object.freeze(catalogs);
}
