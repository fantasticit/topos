import type { TaskRef } from './history-actions.js';
export interface BranchItem extends TaskRef {
  title?: string;
  accessible?: boolean;
}
export interface BranchLink {
  ref: TaskRef;
  newRef?: TaskRef;
}
export interface BranchNode {
  key: string;
  item: BranchItem;
  children: BranchNode[];
}
export const taskRefKey = (ref: TaskRef) => JSON.stringify([ref.workspaceId, ref.sessionId]);
/** 关系只取宿主的派生事实；没有父关系的节点独立显示，不按名称猜树。 */
export function branchNodes(
  items: readonly BranchItem[],
  links: readonly BranchLink[],
): BranchNode[] {
  const nodes = new Map(
    items.map((item) => [
      taskRefKey(item),
      { key: taskRefKey(item), item, children: [] } as BranchNode,
    ]),
  );
  const parentOf = new Map<string, string>();
  for (const link of links) {
    if (!link.newRef) {
      continue;
    }
    const parent = nodes.get(taskRefKey(link.ref));
    const child = nodes.get(taskRefKey(link.newRef));
    if (!parent || !child || parent === child || parentOf.has(child.key)) {
      continue;
    }
    let ancestor: string | undefined = parent.key;
    const seen = new Set<string>();
    while (ancestor && !seen.has(ancestor) && ancestor !== child.key) {
      seen.add(ancestor);
      ancestor = parentOf.get(ancestor);
    }
    if (ancestor === child.key) {
      continue;
    }
    parent.children.push(child);
    parentOf.set(child.key, parent.key);
  }
  return [...nodes.values()].filter((node) => !parentOf.has(node.key));
}
