import type { UiReference } from '@topos/ui-extension';

/** 只读取插件明确公开的标签，宿主不检查领域 payload。 */
export function referenceLookups(
  rows: readonly { references?: readonly UiReference[] | undefined }[],
): Readonly<Record<string, (id: string) => string | undefined>> {
  const groups = new Map<string, Map<string, string>>();
  for (const row of rows) {
    for (const reference of row.references ?? []) {
      if (reference.label.trim() === '') {
        continue;
      }
      let group = groups.get(reference.namespace);
      if (group === undefined) {
        group = new Map();
        groups.set(reference.namespace, group);
      }
      if (!group.has(reference.key)) {
        group.set(reference.key, reference.label);
      }
    }
  }
  return Object.fromEntries(
    [...groups].map(([namespace, group]) => [namespace, (id: string) => group.get(id)]),
  );
}
