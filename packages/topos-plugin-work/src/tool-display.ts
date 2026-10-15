import type { WorkItem } from './types.js';

/** 把查询结果变成模型可读的一行；依赖标识必须逐个保留，不能退化成一句“有依赖”。 */
export function describeWorkItem(item: WorkItem): string {
  const parent = item.parentId === undefined ? '' : ` 父项=#${item.parentId}`;
  const blocked = item.blockReason === undefined ? '' : ` 受阻=${item.blockReason.kind}`;
  const on = item.dependsOn ?? [];
  const deps = on.length === 0 ? '' : ` 依赖=${on.map((one) => `#${one}`).join(',')}`;
  return `#${item.id} [${item.status}/${item.scope}] ${item.title}${parent}${deps}${blocked}`;
}
