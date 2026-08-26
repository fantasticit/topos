/**
 * 受阻的**匹配与安置**：谁在等这个条件、它此刻该落到哪。
 *
 * 从 `tree.ts` 里分出来的直接原因与 `gates.ts` / `terminal.ts` / `depends.ts` 逐字相同
 * ——行数逼出来的（`max-lines` 500）。但这条线本来就该在，而且它是本仓反复出现的**同一条
 * 纪律**：判定与副作用分开（`settle.ts` 第 1 条、`reclaim.ts` 第 1 条、`executors.ts`
 * 第 1 条）。本文件是**判定**：吃一份集合与一个已满足的条件，吐"该发哪几次更新"，
 * 一个字节都不落地。**施加**留在 `tree.ts`——恢复必须走 `applyWorkOperation` 那唯一入口，
 * 否则它就成了一条绕过全部不变量的暗道。
 *
 * 依赖方向因此是单向的：`tree.ts → resume.ts → depends.ts`。反过来 import 一次
 * `applyWorkOperations` 就成环，而那条环的失败形态是模块初始化期的 TDZ 报错
 * （`types.ts` 里 `WORK_NAMESPACE` 那条注释记的是同一个坑）。
 */
import { readyOf } from './depends.js';
import type { BlockReason, BlockResolution, WorkId, WorkItem, WorkOperation } from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

function matches(reason: BlockReason, resolution: BlockResolution): boolean {
  switch (resolution.kind) {
    case 'awaiting-user':
      return reason.kind === 'awaiting-user' && reason.requestId === resolution.requestId;
    case 'awaiting-dependency':
      return reason.kind === 'awaiting-dependency' && reason.workId === resolution.workId;
    case 'awaiting-approval':
      return reason.kind === 'awaiting-approval' && reason.approvalId === resolution.approvalId;
    case 'awaiting-quota':
      return reason.kind === 'awaiting-quota' && reason.resource === resolution.resource;
    default:
      return false;
  }
}

/**
 * 找出正等着这个条件的工作项。
 *
 * **只看 `blocked` 的项**：终态项身上残留的旧原因不该把它复活。
 */
export function findBlockedBy(
  items: readonly WorkItem[],
  resolution: BlockResolution,
): readonly WorkItem[] {
  return items.filter(
    (entry) =>
      entry.status === 'blocked' &&
      entry.blockReason !== undefined &&
      matches(entry.blockReason, resolution),
  );
}

/**
 * 一个等待者此刻该落到哪：**前置全满足了就回到待办，还欠着谁就改指那一位**。
 *
 * 这是 D2 那张分工表的兑现处——`dependsOn` 是声明（不随状态变、不被抹掉），
 * `blockReason` 是"此刻卡在谁身上"，由前者与各前置的状态驱动。不改指的话，一个声明了
 * 两个前置的项会在第一个前置完成时把受阻原因**冻在第一个身上**，于是第二个完成时它谁都
 * 匹配不上，**永远解不开**——正是「等依赖的项永远不会自动解开」那个洞的另一种形态。
 *
 * 返回 `undefined` = 什么都不用动（已经指着该指的那一位了），不谎报一次变更。
 * 没有 `dependsOn` 的项恒为"全满足"，因此老工作项的恢复路径逐字不变。
 */
export function resumeMove(index: Index, entry: WorkItem): WorkOperation | undefined {
  const readiness = readyOf(index, entry);
  if (readiness.ready) {
    return { kind: 'update', id: entry.id, status: 'pending', blockReason: null };
  }
  const reason = entry.blockReason;
  if (reason?.kind === 'awaiting-dependency' && reason.workId === readiness.waitingFor) {
    return undefined;
  }
  return {
    kind: 'update',
    id: entry.id,
    status: 'blocked',
    blockReason: { kind: 'awaiting-dependency', workId: readiness.waitingFor },
  };
}
