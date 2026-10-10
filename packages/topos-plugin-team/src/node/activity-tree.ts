/**
 * 团队活动分区要的那棵**工作项树**（硬切 C6-5，自 App `conversation-work-tree.ts` 迁入）：本会话
 * 实际涉及的项，加上完整父子树与前置依赖；工作区基线本身不代表参与。
 *
 * 「涉及」= 会话级的项 + 本会话里有成员卡的项（本插件自己的卡底稿）+ 两者沿父子与前置关系的闭包。
 */
import type { WorkItemView } from '@topos/plugin-work/wire';

export function involvedWorkTreeOf(
  tree: readonly WorkItemView[],
  cardWorkItems: ReadonlySet<string>,
): readonly WorkItemView[] {
  const links = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    const targets = links.get(from) ?? new Set<string>();
    targets.add(to);
    links.set(from, targets);
  };
  for (const item of tree) {
    if (item.parentId !== undefined) {
      link(item.id, item.parentId);
      link(item.parentId, item.id);
    }
    for (const id of item.dependsOn ?? []) {
      link(item.id, id);
    }
    if (item.blocked?.kind === 'awaiting-dependency' && item.blocked.ref !== undefined) {
      link(item.id, item.blocked.ref);
    }
  }
  const selected = new Set(cardWorkItems);
  for (const item of tree) {
    if (item.scope === 'session') {
      selected.add(item.id);
    }
  }
  const pending = [...selected];
  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    for (const id of links.get(pending[cursor] ?? '') ?? []) {
      if (!selected.has(id)) {
        selected.add(id);
        pending.push(id);
      }
    }
  }
  return tree.filter((item) => selected.has(item.id));
}
