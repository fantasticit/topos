/**
 * 一条工作项**进入进行中**那一刻，把持有它的运行时实例盖在它身上。
 *
 * ## 这一层此前是空的，而空着的代价是整套孤儿回收产线零效果
 *
 * `reclaim.ts` 判孤儿的判据里有一条「记着持有者，且不是当前实例」。而全仓只有一处写过
 * 这个字段：`plugin-subagent` 的 `registry.ts` 建项时盖章。后台作业没有人盖
 * （`JobManagerOptions` 从前有一个必填的 `lifecycleId`，收下之后一次都没读过，现已摘掉），
 * 团队成员更没有——于是产线上 `orphanWorkOf` 恒为空表，一整套判定、回收、留痕、接线与它们的用例全部
 * 在测一件产线上不会发生的事。这正是 CLAUDE.md 点名的那个形态，只是这次缺的不是调用者，
 * 是**唯一的生产者**。
 *
 * 后果不是"少一个功能"：sidecar 重启之后，一条派给成员或作业的项永久停在 `in_progress`，
 * 并靠 `gates.ts` 的 `layer-busy` 把别的项钉死。**钉死的是谁分两档**（D4）：作业那一支
 * 没有实例身份，钉的是**同一层**；成员那一支带 `ref`，钉的是**那一位**、且不看层——
 * `busyPeer` 扫整份索引，范围是整个工作区。
 *
 * ## 四条本模块自己裁决的规矩，改之前先读
 *
 *  1. **盖章与状态必须落在同一次 `apply` 里。** 因此它是一层**改写操作**的装饰器，
 *     而不是"推进之后再补一次写"。分成两次写的话，两次之间死掉的进程会留下一条
 *     「在进行中、没有持有者」的记录——那是孤儿判定**唯一**判不出来的形状，也就是说，
 *     那个窗口里崩溃的进程留下的项，正是本模块要救的那种项。
 *
 *  2. **不区分「这一次进入」与「本来就在进行中」。** `dispatch.ts` 必须区分（起两次进程
 *     是不可回滚的事故），本模块不必：盖自己的章是幂等的，重复盖一次的结果逐字节相同。
 *     要区分就得像它那样多读一次盘，而那次读的唯一收益是"两个进程共写同一棵树"的场景
 *     ——那个场景本仓由会话锁排除，为它多付一次全表读不划算。**如实记边界**：真出现
 *     两个实例同写一棵树时，后一次更新会把持有者改成自己，前一个实例的项因此漏判。
 *
 *  3. **不看执行者的种类。** "谁可能成为孤儿"是**判定**那一侧的问题（`reclaim.ts` 用
 *     `isDispatchableAssignee` 回答：只有握在执行体手里的项才可能随进程一起没了）。
 *     在这里再判一次要先把那一项读回来，且会立刻变成同一条判据的第二份——两份迟早分叉，
 *     而分叉之后没有任何用例会变红（`reclaim.ts` 第 2 条）。给 `self` 项盖章不是谎话：
 *     那一刻确实是这个实例在推它，只是它不会被回收（agent 自己的循环重启后能接着推）。
 *
 *  4. **不给 `lifecycleId` 就整层不装。** 与 `workAgentExtension` 里孤儿回收（`prepare`）的条件**是同一个**：
 *     分不清"别的实例正握着它"和"上一个实例死了"的部署，既不该盖章也不该回收。
 *     两处条件如果不同，会出现"盖了章没人收"或"要收却没章"这种谁都解释不清的中间态。
 */
import type { WorkApplyResult, WorkItem, WorkOperation, WorkStore } from './types.js';

export interface ClaimingStoreOptions {
  readonly store: WorkStore;
  /** 当前运行时实例标识。与 `reclaim.ts` 拿去比对的是同一个值。 */
  readonly lifecycleId: string;
}

/**
 * 给"推进到进行中"那一条操作补上持有者。其余操作**原样透传**。
 *
 * 覆盖调用方自己传的 `lifecycleId`：这个字段只有一个诚实的来源——真的在跑它的那个实例。
 * 调用方能指定的话，一次手抄错的标识会让那一项永远收不掉（它假装自己属于一个不存在的
 * 实例）或永远被误收（它假装自己属于别人）。
 */
function claimed(operation: WorkOperation, lifecycleId: string): WorkOperation {
  return operation.kind === 'update' && operation.status === 'in_progress'
    ? { ...operation, lifecycleId }
    : operation;
}

/**
 * 包一层：这次运行推进的每一项都写下"是我在跑"。
 *
 * **装在最外面**（`workStoreFor` 里包在派发层之外）：改写要在发帧与派发**之前**发生，
 * 那两层看到的才是真正落盘的那一批操作。
 */
export function claimingWorkStore(options: ClaimingStoreOptions): WorkStore {
  return {
    load(): Promise<readonly WorkItem[]> {
      return options.store.load();
    },
    apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult> {
      return options.store.apply(
        operations.map((operation) => claimed(operation, options.lifecycleId)),
      );
    },
  };
}
