/**
 * **把「召唤」这个用户动作留在会话日志里**（`topos-expert-market` D4 的第三个边界）。
 *
 * ## 为什么不新加一种会话事件类型
 *
 * 第一版的答案是「落一条会话事件」，**被独立评审推翻了**，照抄那段结论：
 *
 * > `assistant.message` 上**没有说话者**。重放时投影出的历史是一串无差别的 assistant
 * > 消息，换了三次专家，投影出来还是同一个声音。**落一条事件解决不了它**——要真解决
 * > 得在投影层给消息带上说话者（改 `session/derive.ts`），影响面远大于加一个事件类型。
 * >
 * > 而「重放拿得回当时的提示词」这件事 `system.prompt` **已经免费提供**（换专家 →
 * > persona 节内容变 → 指纹变 → append 一条新的）。
 *
 * 于是：**协议 v1 已冻结，加东西只准抬次版本，而这里够不上**。走 `extension` 信封
 * ——它本来就是给能力块留的逃生舱，core 不解释、只搬运。
 *
 * ## 它刻意**不**登记投影规则
 *
 * 没有投影规则的扩展事件进不了模型历史（`session/model-visible.ts`）。这正是要的：
 * 模型该从**系统提示词**知道自己是谁，不该从一条历史事件里读到「你在第 7 步被换成了
 * 某某」。这条事件的读者是人——排障的人问「这段对话中途换过人吗」。
 *
 * ## 只记控制面那两下，不记 `team_start`
 *
 * 这条事件回答的是「**用户**召唤了谁」。模型自己调 `team_start` 换阵容时，那次调用
 * 本来就以 `assistant.message` 的 `toolCalls` + `tool.result` 落在同一条日志里——
 * 再记一条只会让同一件事有两处记载，而两处迟早对不上。
 */
import { openSessionLog, type WorkspaceContext } from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';

/**
 * 投影键。形态与其余扩展事件一致（`memory.injected` / `work.injected` / `subagent.report`）。
 *
 * **拎成常量**：用例按它过滤，写入按它落盘，两处各写一遍字面量的话，改错的那一次
 * 的现象是「日志里查不到召唤记录」——而那不报错。
 */
export const SUMMON_SELECTED_EVENT = 'summon.selected';

/**
 * 记一条。`summoned` 为 `undefined` 即「取消召唤」，payload 里是 `null`。
 *
 * `applySummon` 在同一把转换锁和外部提交锁内先准备绑定、再落状态，最后一次追加召唤
 * 与绑定事件；追加失败会恢复旧状态和旧绑定。这样 RPC 报失败时不会留下半次转换。
 */
export async function recordSummon(
  workspace: WorkspaceContext,
  sessionId: string,
  summoned: SummonRef | undefined,
  binding?: {
    readonly agent: string;
    readonly project: string;
    readonly summoned: string;
    readonly instructions: string;
  },
): Promise<void> {
  const log = openSessionLog({ store: workspace.events, sessionId });
  await log.append([
    {
      type: 'extension',
      extType: SUMMON_SELECTED_EVENT,
      payload: { summoned: summoned === undefined ? null : { ...summoned } },
    },
    ...(binding === undefined
      ? []
      : [
          {
            type: 'extension' as const,
            extType: 'topos.external-agent.binding',
            payload: binding,
            at: Date.now(),
          },
        ]),
  ]);
}
