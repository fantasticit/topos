import type { WorkItem, WorkStore } from '@topos/plugin-work';
import { authorize } from '../authority.js';
import { memberParamsOf, type TeamConfig } from '../types.js';

export type SettleGuardVerdict =
  { readonly kind: 'allow' } | { readonly kind: 'reassigned'; readonly member: string };

/** 归属唯一判据仍是团队编排权；读盘失败或不存在交给收尾器产生准确诊断。 */
export async function settleGuard(input: {
  readonly store: WorkStore;
  readonly team: TeamConfig | undefined;
  readonly dispatched: WorkItem;
}): Promise<SettleGuardVerdict> {
  const member = memberParamsOf(input.dispatched.assignee);
  if (input.team === undefined || member === undefined) {
    return { kind: 'allow' };
  }
  let items: readonly WorkItem[];
  try {
    items = await input.store.load();
  } catch {
    return { kind: 'allow' };
  }
  if (!items.some((item) => item.id === input.dispatched.id)) {
    return { kind: 'allow' };
  }
  return authorize(
    { team: input.team.name, role: 'member', member },
    { kind: 'update', id: input.dispatched.id },
    { team: input.team, items },
  ).ok
    ? { kind: 'allow' }
    : { kind: 'reassigned', member };
}
