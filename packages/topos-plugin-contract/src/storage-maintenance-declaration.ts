import { arrayOf, fail, objectOf, rejectUnknown, stringOf } from './manifest-fields.js';
import { parseStorageDeclarations } from './storage-declaration.js';
export function storageDeclarationsOf(raw: Record<string, unknown>) {
  return {
    ...(raw.storage === undefined ? {} : { storage: parseStorageDeclarations(raw.storage) }),
    ...(raw.storageMaintenance === undefined
      ? {}
      : { storageMaintenance: parseStorageMaintenanceDeclarations(raw.storageMaintenance) }),
  };
}
export function parseStorageMaintenanceDeclarations(
  value: unknown,
): readonly { readonly id: string }[] {
  const items = arrayOf(value, 'toposPlugin.declares.storageMaintenance').map((item) => {
    const raw = objectOf(item, '维护贡献');
    rejectUnknown(raw, ['id'], '维护贡献');
    const id = stringOf(raw.id, '维护贡献.id');
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) {
      return fail('维护贡献标识必须是 1 至 64 位小写字母、数字或连字符。');
    }
    return Object.freeze({ id });
  });
  if (items.length > 32 || new Set(items.map((item) => item.id)).size !== items.length) {
    return fail('维护贡献最多 32 项，标识不得重复。');
  }
  return Object.freeze(items);
}
