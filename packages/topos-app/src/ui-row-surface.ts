import type { GuiRow } from './transcript-model.js';

/** 同身份低优先级数据保留在日志投影中，只在展示时让位。 */
export function visibleIdentityRows(
  rows: readonly GuiRow[],
  available: (row: GuiRow) => boolean,
): readonly GuiRow[] {
  const winners = new Map<string, GuiRow>();
  for (const row of rows) {
    const identity = row.displayIdentity;
    if (identity === undefined) {
      continue;
    }
    const key = JSON.stringify([identity.namespace, identity.key]);
    const previous = winners.get(key);
    if (
      previous === undefined ||
      (available(row) && !available(previous)) ||
      (available(row) === available(previous) &&
        identity.priority > (previous.displayIdentity?.priority ?? 0))
    ) {
      winners.set(key, row);
    }
  }
  return rows.filter(
    (row) =>
      row.displayIdentity === undefined ||
      winners.get(JSON.stringify([row.displayIdentity.namespace, row.displayIdentity.key])) === row,
  );
}

/** 只在当前可见序列中合并相邻同归属的插件分组。 */
export function groupExtensionRows(
  rows: readonly (GuiRow | readonly GuiRow[])[],
): readonly (GuiRow | readonly GuiRow[])[] {
  const out: Array<GuiRow | GuiRow[]> = [];
  for (const entry of rows) {
    if (Array.isArray(entry)) {
      out.push([...entry]);
      continue;
    }
    const row = entry as GuiRow;
    if (row.kind !== 'extension' || row.extensionGroup === undefined) {
      out.push(row);
      continue;
    }
    const previous = out[out.length - 1];
    const head = Array.isArray(previous) ? previous[0] : undefined;
    if (
      head?.extensionOwner === row.extensionOwner &&
      head?.extensionGroup === row.extensionGroup &&
      Array.isArray(previous)
    ) {
      previous.push(row);
    } else {
      out.push([row]);
    }
  }
  return out;
}
