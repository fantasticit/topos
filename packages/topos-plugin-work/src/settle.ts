/**
 * 执行体跑完之后，**把结局写回工作项**。
 *
 * `executors.ts` 回答的是"这一项该由谁跑"，它到 `dispatch` 返回「起来了」为止就交差了
 * ——那个 promise 只表示起没起来，不表示跑没跑完。缺的一直是另一半：**跑完之后谁收尾**。
 * 现状是没人收：成员执行体（`composition/member.ts`）跑完后结论上了黑板、协议事件也发了，
 * 那条工作项仍然停在 `in_progress`；`work/job.ts` 的 `JobOutcome` 同样没有任何生产调用者。
 * 于是每一条派出去的活都成了一条**永不收尾的工作项**，占着同层那个唯一的进行中名额
 * （`gates.ts` 的 `layer-busy`），后面的活全部推不动。
 *
 * ## 为什么单开一个模块，而不是做成注册表的第二个回调
 *
 * `executors.ts` 明写着「本模块不认识存储」，而收尾这件事**除了写存储什么都不是**。
 * 更硬的理由是**寿命对不上**：派发是一次同步的问答（问完就完），收尾是在**任意晚**的
 * 时刻由执行体自己回调触发的（作业的 `onFinished` 在子进程退出时、成员的在 `done` 兑现时）。
 * 把它挂成注册表的回调，等于要求注册表活到最后一个作业结束——而注册表是按运行装配的，
 * 那条命令可能比这次运行活得久。两件事各自有各自的触发源，就该各自成篇。
 *
 * ## 五条本模块自己裁决的规矩，改之前先读
 *
 *  1. **判定与副作用分开**（与 `reclaim.ts` 第 1 条、`executors.ts` 第 1 条同一条纪律）。
 *     `jobSettlement` / `memberSettlement` 是纯函数：吃一份执行体的结局，吐一份"该往树上
 *     写什么"，同参两次结论逐字相同，一个字节都不落盘。读盘与写盘留在 `createWorkSettler`。
 *
 *  2. **一次结局只对一条工作项发一次 `update`，本模块不做批量。** `reclaim.ts` 第 4 条讲的是
 *     "一批里只要有一条被拒，整批一个字都不落盘"，因而它被迫按深度逐条提交。这里连批都
 *     没有：结局是一条一条到手的（一个作业退出、一个成员收场），凑成批只会把那条陷阱
 *     重新引进来。级联（失败项之下的活后代被收成 `cancelled`）由树在**一次操作内部**完成，
 *     不外泄成额外的操作（`terminal.ts` 第 3 条）。
 *
 *  3. **终态映射不另立一套，逐条对齐仓里已有的口径。** 见 `SETTLED_MEMBER_STATUS`。
 *
 *  4. **写回被拒不许静默。** 终态不变量会拒掉一批真实存在的写回——最常见的是
 *     `open-children`（成员建了子项没了结，却报自己 completed）。被拒了却不吭声，现象就是
 *     "它明明跑完了，树上还写着进行中"，与本模块要根治的那个 bug 一模一样。出口
 *     **必填、无缺省**，理由照抄 `executors.ts` 第 2 条：给了缺省就等于允许"装配时忘了它"，
 *     而忘掉的后果恰恰是无声的。
 *
 *  5. **幂等靠先读盘，不靠让存储去拒。** 已是终态的项**一个操作都不发**（与
 *     `reclaim.ts` 的幂等同一形状），也**不会被改成别的**：一次"用户按停"与"它刚好跑完"
 *     是正常竞态，先落盘的那个说了算，后到的那份结局如实报成 `already-settled`
 *     ——不是失败，两边都没做错事（与 `subagent/registry.ts` 里"幂等的假，不是错误"同理）。
 */
import type { AgentEventSink, BlobLocator } from '@topos/core';

import { jobSettledDisplayEvent } from './display.js';
import { messageOf } from './error-message.js';
import type { JobOutcome } from './job.js';
import { isTerminalStatus } from './terminal.js';
import type { WorkId, WorkItem, WorkRejectionCode, WorkStatus, WorkStore } from './types.js';

/** 一次收尾能写进去的状态：三个终态，一个不多。收尾按定义写不出 `pending` / `blocked`。 */
export type SettledWorkStatus = Extract<WorkStatus, 'done' | 'failed' | 'cancelled'>;

/**
 * 一次收尾**要往树上写什么**。执行体各自的结局形状先归一到这里，写盘那一侧因此
 * 只认识一种输入——多一种执行体就多一条写盘路径的话，"写回"这件事会有 N 份判据。
 */
export interface WorkSettlement {
  readonly workId: WorkId;
  readonly status: SettledWorkStatus;
  /**
   * 失败 / 被叫停的原因。**落在 `WorkItem.terminalReason` 上，不挤进 `detail`**
   * （`subagent/registry.ts` 的先例）：挤进去的话"为什么失败"就依赖一段分隔符文案，
   * 改一次措辞所有读取方一起失效。成功时没有这个字段，不用空串占位。
   */
  readonly reason?: string | undefined;
  /** 完整输出的持久化位置。 */
  readonly outputLocator?: BlobLocator | undefined;
}

/**
 * 成员终态 → 工作项终态。
 *
 * **与 `subagent/registry.ts` 的 `STATUS_TO_WORK` 逐字对齐**，取值域也一模一样
 * （`completed` / `failed` / `interrupted`）。对齐的是那一处而不是 `reclaim.ts`，因为两者
 * 问的是**不同的问题**：
 *
 *  - 这里与子代理那里问的是「它自己怎么收的场」——被叫停是一个**决定**，记 `cancelled`；
 *    与 `job.ts` 的 `statusOf`（"取消不是失败"）同一条。把它记成 `failed`，失败预算与
 *    重试策略就建立在一个假事实上。
 *  - `reclaim.ts` 问的是「持有它的进程没了，这条半截记录算什么」——那**不是一个决定**，
 *    没有人做过"停掉它"这个选择，因此记 `failed` 而不是 `cancelled`。
 *
 * 写成表而不是 switch，是为了让"成员将来加一种终态"在**类型上**就现形：
 * `Record<MemberTerminalStatus, …>` 缺一个键就编译不过，而不是多一条静默漏网的结局。
 */
const SETTLED_MEMBER_STATUS: Record<MemberTerminalStatus, SettledWorkStatus> = {
  completed: 'done',
  failed: 'failed',
  /** **`cancelled` 而不是 `failed`**：被撤回不是一次失败（与子代理、作业同规矩）。 */
  interrupted: 'cancelled',
};

/**
 * 成员结局里本模块用得到的那部分。
 *
 * 刻意**只写用得到的字段**（结构化匹配，`MemberOutcome` 原样传得进来）：直接 import
 * `composition/member.ts` 会让 `work/` 反过来依赖组合根，而组合根是唯一把接缝具体化的
 * 地方——那条依赖一旦成立，工作项这一层就再也不能独立于装配存在了。
 * 终态闭集在本模块自己写一份（硬切 C6-1 起成员线上契约归 `@topos/plugin-team`，而本包是它的
 * 依赖、引不回去）；团队插件把自己的终态交进来时由结构化匹配在编译期对账，多一种终态即编译不过。
 */
export type MemberTerminalStatus = 'completed' | 'failed' | 'interrupted';

export interface MemberSettlementInput {
  readonly status: MemberTerminalStatus;
  readonly reason?: string | undefined;
  readonly outputLocator?: BlobLocator | undefined;
}

/**
 * 作业结局 → 该往树上写什么。**纯函数**。
 *
 * `JobOutcome.status` 的取值域与工作项终态逐字相同（`job.ts` 的 `statusOf` 就是照着
 * 工作项终态定的），因此这里没有翻译，只有搬运——**别在这儿"顺手规整"一下**：
 * 一旦两侧取值不再逐字相同，该做的是在 `job.ts` 那边显式加映射，而不是在这里悄悄兜底。
 *
 * `output`（进上下文的正文）**不写进工作项**：那是给模型看的一段文本，工作项要的是
 * "它跑成了什么"。塞进 `detail` 会把任务描述覆盖掉，而完整输出本来就有 `outputLocator`。
 */
export function jobSettlement(outcome: JobOutcome): WorkSettlement {
  return {
    workId: outcome.workId,
    status: outcome.status,
    ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
    ...(outcome.locator === undefined ? {} : { outputLocator: outcome.locator }),
  };
}

/**
 * 成员结局 → 该往树上写什么。**纯函数**。
 *
 * `workId` 由调用方给：成员的结局里没有它（`MemberOutcome` 只带会话标识），而起它的
 * 执行体手里正拿着整条工作项。
 *
 * 原因**没有就是没有**，不编一个（与 `reclaim.ts` 第 2 条同规矩）。`summary` 同样不写进来：
 * 它是结论，归黑板；把结论塞进 `terminalReason`，那个字段就同时是"为什么没成"和
 * "得出了什么"，两种读法迟早打架。
 */
export function memberSettlement(workId: WorkId, outcome: MemberSettlementInput): WorkSettlement {
  return {
    workId,
    status: SETTLED_MEMBER_STATUS[outcome.status],
    ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
    ...(outcome.outputLocator === undefined ? {} : { outputLocator: outcome.outputLocator }),
  };
}

/** 一次写回没写成。**不抛**：收尾跑在执行体的回调里，抛出去多半没人接得住。 */
export interface WorkSettlementRejection {
  readonly workId: WorkId;
  /** 本次想写进去的终态。 */
  readonly status: SettledWorkStatus;
  /** 存储给的拒绝码；写入是抛出来的（而非返回拒绝）时没有这一项，**不许编一个**。 */
  readonly code?: WorkRejectionCode | undefined;
  readonly message: string;
}

/** 一次写回的结局。三支与三种真实处境一一对应，**不合并**。 */
export type WorkSettleOutcome =
  | {
      readonly kind: 'settled';
      readonly workId: WorkId;
      readonly status: SettledWorkStatus;
      /**
       * 这次收尾**顺带被级联收走**的那些后代（一律 `cancelled`）。
       *
       * 转出来而不是让调用方去 diff：与 `WorkApplyResult.cascaded` 同一条理由——
       * 靠解析 `terminalReason` 里那句中文去认它们，是把一条会烧 CPU 的路径押在措辞上。
       */
      readonly cascaded: readonly WorkId[];
    }
  | {
      /** 盘上早就终结了。**不是失败**：那是一次正常竞态，先落盘的那个说了算。 */
      readonly kind: 'already-settled';
      readonly workId: WorkId;
      /** 盘上**现有的**状态，不是本次想写的那个。 */
      readonly status: WorkStatus;
    }
  | ({ readonly kind: 'rejected' } & WorkSettlementRejection);

export interface WorkSettlerOptions {
  readonly store: WorkStore;
  /** 写回被拒的去处。**必填、无缺省**，理由见文件头第 4 条。 */
  readonly onRejected: (rejection: WorkSettlementRejection) => void;
  /**
   * 宿主可见事件的出口。**由组合根给，本模块不造。**
   *
   * 今天只有作业收场用它（`display.ts`）：那是唯一一种「结局里有东西、而账本按设计
   * 不收它」的结局——`output` 与 `exitCode` 在 `jobSettlement` 里被丢掉，剩下两样落在
   * 只写字段上。成员收场不同：它的 `summary` 已经由 `member.report` 发出去了。
   *
   * 不给即卡不发、写回照做。那是**明确的降级**，不是错误。
   */
  readonly emit?: AgentEventSink | undefined;
}

export interface WorkSettler {
  /** 把一份已归一的结局写回去。 */
  settle(attempt: WorkItem, settlement: WorkSettlement): Promise<WorkSettleOutcome>;
  /**
   * 作业收场的直接出口：签名与 `JobManagerOptions.onFinished` 对得上，装配点因此
   * 写得出 `onFinished: settler.settleJob`——中间没有一处需要它自己再翻译一遍映射。
   */
  settleJob(attempt: WorkItem, outcome: JobOutcome): Promise<WorkSettleOutcome>;
  /** 成员收场的直接出口。启动时原 attempt 提供不可伪造的 CAS 身份。 */
  settleMember(attempt: WorkItem, outcome: MemberSettlementInput): Promise<WorkSettleOutcome>;
}

export function createWorkSettler(options: WorkSettlerOptions): WorkSettler {
  /** 报出去**并**交回同一份结局：两边内容相同（与 `executors.ts` 的 `stall` 同规矩）。 */
  const reject = (rejection: WorkSettlementRejection): WorkSettleOutcome => {
    options.onRejected(rejection);
    return { kind: 'rejected', ...rejection };
  };

  const write = async (
    attempt: WorkItem,
    settlement: WorkSettlement,
  ): Promise<WorkSettleOutcome> => {
    try {
      const result = await options.store.apply([
        {
          kind: 'update',
          id: settlement.workId,
          status: settlement.status,
          ifStatus: 'in_progress',
          ifAssignee: attempt.assignee,
          ifLifecycleId: attempt.lifecycleId ?? null,
          ifAttempt: attempt.attempt ?? null,
          // 三个字段各归各位：状态答"收成了什么"，`terminalReason` 答"为什么"，
          // `outputLocator` 答"完整输出在哪"。一个都不许挤进 `detail`。
          ...(settlement.reason === undefined ? {} : { terminalReason: settlement.reason }),
          ...(settlement.outputLocator === undefined
            ? {}
            : { outputLocator: settlement.outputLocator }),
        },
      ]);
      if (!result.ok) {
        return reject({
          workId: settlement.workId,
          status: settlement.status,
          code: result.code,
          message: result.message,
        });
      }
      return {
        kind: 'settled',
        workId: settlement.workId,
        status: settlement.status,
        cascaded: result.cascaded ?? [],
      };
    } catch (error) {
      // 落盘抛错与被拒是同一种后果（这一项没收成尾），因此走同一个出口；
      // 成因不同（存储炸了 vs 不变量拦下）所以拒绝码只有后者才有，前者**不编一个**。
      return reject({
        workId: settlement.workId,
        status: settlement.status,
        message: messageOf(error),
      });
    }
  };

  const settle = async (
    attempt: WorkItem,
    settlement: WorkSettlement,
  ): Promise<WorkSettleOutcome> => {
    if (attempt.id !== settlement.workId) {
      return reject({
        workId: settlement.workId,
        status: settlement.status,
        code: 'invalid-input',
        message: `执行 attempt ${attempt.id} 与结局 ${settlement.workId} 不属于同一工作项`,
      });
    }
    let current: WorkItem | undefined;
    try {
      current = (await options.store.load()).find((item) => item.id === settlement.workId);
    } catch (error) {
      return reject({
        workId: settlement.workId,
        status: settlement.status,
        message: `读工作项失败：${messageOf(error)}`,
      });
    }
    if (current === undefined) {
      // 树上没有这一项：执行体跑了一个树上不存在的活，那是一次装配事故。
      // 静默掉的话，"结局丢了"与"它正常收尾了"在调用方那里长得一模一样。
      return reject({
        workId: settlement.workId,
        status: settlement.status,
        code: 'not-found',
        message: `工作项 ${settlement.workId} 不在树上，这份结局没有地方可写`,
      });
    }
    if (isTerminalStatus(current.status)) {
      // 幂等（文件头第 5 条）：**一个操作都不发**，也不把它改成别的。
      return { kind: 'already-settled', workId: settlement.workId, status: current.status };
    }
    return write(attempt, settlement);
  };

  /**
   * 作业收场，外加**那张给人看的卡**。
   *
   * 卡在 `settle` **之后**发，且只在真的写回去了才发（`settled`）——被拒（树上没有
   * 这一项 / 存储炸了）与幂等（`already-settled`，那一次早就发过卡了）都不发。
   * 位置上移的后果说得出口：屏幕上出现一张「作业失败了」的卡，而账本上那一项还停在
   * 进行中，两者说的话不一致，且没有任何一处会报错。
   */
  const settleJobAndShow = async (
    attempt: WorkItem,
    outcome: JobOutcome,
  ): Promise<WorkSettleOutcome> => {
    const result = await settle(attempt, jobSettlement(outcome));
    if (result.kind === 'settled') {
      options.emit?.(jobSettledDisplayEvent(outcome));
    }
    return result;
  };

  return Object.freeze({
    settle,
    settleJob: settleJobAndShow,
    settleMember: (attempt: WorkItem, outcome: MemberSettlementInput): Promise<WorkSettleOutcome> =>
      settle(attempt, memberSettlement(attempt.id, outcome)),
  });
}
