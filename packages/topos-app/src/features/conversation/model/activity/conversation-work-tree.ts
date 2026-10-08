import type { WorkItemView } from '@topos/plugin-work/wire';
import { workIdOfRow } from '@/features/conversation/model/activity/active-dock.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/** 当前会话实际涉及的项，加上完整父子树与前置依赖；工作区基线本身不代表参与。 */
export function conversationWorkTreeOf(
  rows: readonly GuiRow[],
  tree: readonly WorkItemView[],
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
  const selected = new Set(
    rows.flatMap((row) => {
      const id = workIdOfRow(row);
      return id === undefined ? [] : [id];
    }),
  );
  // 宿主只交付本会话参与过的会话级任务，基线本身已是归属证据。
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
