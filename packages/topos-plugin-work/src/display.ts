/**
 * **后台作业收场时，转录里那张卡**（`topos-plugin-surface` D1 的 L0）。
 *
 * ## 它补的是什么
 *
 * `work.delta` 让任务行的状态翻转看得见（进行中 → 失败），而**为什么失败**一个字都没有。
 * 那三样在代码里全是现成的：`job.ts` 的 `settle()` 把 stdout+stderr 拼好、超阈溢出到
 * blob，连同 `exitCode` 与 `reasonOf()` 算出来的那句话一起交给 `onFinished`；
 * 随后 `jobSettlement` 只搬走 `status` / `reason` / `outputLocator`，**`output` 与
 * `exitCode` 当场丢弃**。
 *
 * 丢 `output` 是对的——工作项不该装一坨 stdout（`settle.ts` 的注释写着这条）。错的是
 * **它没有第二个去处**。剩下两样落在 `terminalReason` / `outputLocator` 上，而那两个
 * 字段**不在线上视图里**（`publish.ts` 的 `workItemViewOf` 一个都不发），于是它们是
 * 只写字段：写进去了，没有任何人读得到。
 *
 * 这张卡就是那个第二去处：**给人看的那一份**，进帧流不进账本。
 *
 * ## 为什么不改 `workItemViewOf` 把那两个字段发出去
 *
 * 那是**协议变更**（`protocol/work.ts` 的 `WorkItemView` 已经冻进 v1），而且它答的是
 * 另一个问题：任务行是一份**当前状态**的投影，会被后续的 delta 覆盖、会随压缩滚走；
 * 「这次作业是怎么结束的」是一件**发生在某一刻的事**，它该待在转录的那个位置上，
 * 与当时的上下文挨着。两者都要，不是二选一。
 *
 * ## `display` 不进会话日志
 *
 * 「模型可见即已记录」是单向的（模型可见 ⇒ 已记录），对它一无要求。作业的输出**本来
 * 就另有落点**：截断过的正文由收尾器注入模型上下文，完整的那份在 blob 里。代价如实说：
 * **重放一条历史会话时看不见这些卡**，与 `work.delta` 今天的处境逐字相同。
 */
import { extensionDisplayEvent, type ExtensionDisplay } from '@topos/core/extension';
import type { AgentEvent } from '@topos/core';

import { WORK_NAMESPACE } from './types.js';
import type { JobOutcome } from './job.js';

/** 事件名。线上类型是 `<WORK_NAMESPACE>.<它>`。 */
export const JOB_SETTLED_DISPLAY_EVENT = 'job-settled';

/**
 * 那条卡在线上的事件类型。
 *
 * **算出来而不是抄一个字面量**：`extensionEventType` 那道撞名闸（插件名 + 事件名恰好
 * 拼成核心事件类型时抛）只有真的经过它才生效。
 */
export const JOB_SETTLED_DISPLAY_TYPE = displayTypeOf();

function displayTypeOf(): string {
  const probe = extensionDisplayEvent({
    pluginId: WORK_NAMESPACE,
    name: JOB_SETTLED_DISPLAY_EVENT,
    display: { title: '' },
  });
  return probe.unknownType;
}

/** 三种结局各自的说法与色调。**取消不是失败**，色调也不该是。 */
const OUTCOME: Readonly<
  Record<JobOutcome['status'], { readonly state: string; readonly tone: string }>
> = {
  done: { state: '已完成', tone: 'green' },
  failed: { state: '失败', tone: 'rose' },
  cancelled: { state: '已取消', tone: 'slate' },
};

/** 卡上那份呈现描述。抽出来是为了让用例断言得到它，而不必先跑一次收尾器。 */
export function jobSettledDisplayOf(outcome: JobOutcome): ExtensionDisplay {
  const shape = OUTCOME[outcome.status];
  return {
    title: `后台作业 #${outcome.workId}`,
    // 图标取终端那一枚：作业就是一条命令，与 `Bash` 那张工具卡是同一件事的后台版本。
    icon: 'terminal',
    tone: shape.tone,
    tag: '后台作业',
    state: shape.state,
    blocks: [
      {
        kind: 'fields',
        fields: [
          /*
           * **退出码原样，不翻译成"成功/失败"**——状态那一栏已经答了那个问题，
           * 而 `2` 与 `127` 对排障的人是两件完全不同的事。`null`（被信号打死、
           * 没能启动）同样照发：把它抹成 0 或 -1 都是在编一个没发生过的事实。
           */
          ...(outcome.exitCode === undefined ? [] : [{ key: '退出码', value: outcome.exitCode }]),
          ...(outcome.reason === undefined ? [] : [{ key: '原因', value: outcome.reason }]),
          /*
           * 完整输出的落点。**只在真的溢出时才有**（`locator` 未超阈时就没有），
           * 给一个恒有的字段等于让"输出全在上面那段里"与"上面那段是截断的"分不开。
           */
          ...(outcome.locator === undefined
            ? []
            : [{ key: '完整输出', value: `${outcome.locator}（上面那段是截断的）` }]),
        ],
      },
      /*
       * 作业自己说的话。**纯文本，不当 markdown 渲染**：stdout 里的 `#`、`*`、下划线
       * 是命令的输出而不是排版意图，按 markdown 吃掉会让一行报错变成一级标题。
       */
      { kind: 'text', text: outcome.output, format: 'plain' },
    ],
  };
}

/**
 * 造那条事件。
 *
 * `message` 是**读不出呈现描述时的那一行**：命令行今天对扩展事件是静默丢弃的，
 * 而更老的界面根本没有 `PresentationCard`。
 */
export function jobSettledDisplayEvent(outcome: JobOutcome): AgentEvent {
  const shape = OUTCOME[outcome.status];
  return extensionDisplayEvent({
    pluginId: WORK_NAMESPACE,
    name: JOB_SETTLED_DISPLAY_EVENT,
    display: jobSettledDisplayOf(outcome),
    message: `后台作业 #${outcome.workId} ${shape.state}${
      outcome.reason === undefined ? '' : `：${outcome.reason}`
    }。`,
  });
}
