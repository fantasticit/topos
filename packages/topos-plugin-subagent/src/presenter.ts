/**
 * 实时卡的**唯一生产者**：按子代理维护一张卡的事实，在开始与收尾两个时刻各发一张完整卡
 * （`presentation.ts` 的 `liveCardOf`）。
 *
 * 子代理的中间过程一条都不上父会话的帧流（上下文防火墙，见 `suite.ts`），父流上关于它的痕迹只有
 * 这两张卡。本插件是唯一且有序的生产者，界面因此只做「同键整张替换」，不再合并乱序帧。
 *
 * **吸收派出它的那张工具卡**要知道那次调用的标识，而工具执行体按设计拿不到它
 * （core `loop/pipeline.ts`：调用标识只绑在进度通道上）。执行前拦截点拿得到，且递给它的入参与
 * 随后交给执行体的是同一个对象——于是在执行前记下「这份入参属于哪次调用」，执行体按入参取回。
 * 记录用弱引用表，调用结束即随入参回收。
 */
import { PRESENTATION_FIELD, type ExtensionDisplay } from '@topos/core/extension';
import { unknownAgentEvent, type AgentEvent } from '@topos/core/protocol';

import { liveCardOf, type LiveCardFacts } from './presentation.js';
import type { SubagentReport, SubagentSpec } from './types.js';
import { SUBAGENT_CARD_EVENT } from './wire.js';

export interface SubagentPresenterOptions {
  /** 父运行的事件出口。没有就不发（照样记事实，收尾仍能给报告事件配称呼）。 */
  readonly emit?: ((event: AgentEvent) => void) | undefined;
  /** 子代理标识 → 它那份执行记录所在的派生会话。 */
  readonly childSessionIdOf: (subagentId: string) => string;
}

export interface SubagentPresenter {
  /** 执行前拦截点：记下这份入参属于哪次调用。 */
  noteCall(input: unknown, callId: string): void;
  /** 执行体：这份入参属于哪次调用（取不到即缺席，卡片照发、只是不吸收工具卡）。 */
  callIdOf(input: unknown): string | undefined;
  /** 账本将要起这名子代理：它由哪次调用派出。 */
  dispatched(subagentId: string, callId: string | undefined): void;
  /** 起来了（专家解析成功之后）：发第一张卡。 */
  started(spec: SubagentSpec, title: string | undefined): void;
  /** 收尾：发收尾那张卡。 */
  settled(report: SubagentReport): void;
  /** 卡片上用过的称呼：报告事件封存历史卡时用同一个。 */
  titleOf(subagentId: string): string | undefined;
}

function frameOf(display: ExtensionDisplay): AgentEvent {
  return unknownAgentEvent(SUBAGENT_CARD_EVENT, {
    type: SUBAGENT_CARD_EVENT,
    [PRESENTATION_FIELD]: display,
  });
}

export function createSubagentPresenter(options: SubagentPresenterOptions): SubagentPresenter {
  const calls = new WeakMap<object, string>();
  const dispatchedBy = new Map<string, string>();
  const cards = new Map<string, LiveCardFacts>();
  const publish = (facts: LiveCardFacts): void => {
    cards.set(facts.id, facts);
    try {
      options.emit?.(frameOf(liveCardOf(facts)));
    } catch {
      // 卡片只是一层呈现：出口炸了不该把一次跑得好好的子代理带下水。
    }
  };
  return {
    noteCall(input, callId) {
      if (typeof input === 'object' && input !== null) {
        calls.set(input, callId);
      }
    },
    callIdOf(input) {
      return typeof input === 'object' && input !== null ? calls.get(input) : undefined;
    },
    dispatched(subagentId, callId) {
      if (callId !== undefined) {
        dispatchedBy.set(subagentId, callId);
      }
    },
    started(spec, title) {
      const callId = dispatchedBy.get(spec.id);
      publish({
        id: spec.id,
        title,
        expert: spec.expert,
        status: 'running',
        task: spec.task,
        childSessionId: options.childSessionIdOf(spec.id),
        ...(callId === undefined ? {} : { dispatchCallId: callId }),
      });
    },
    settled(report) {
      /*
       * 没起来就收尾（专家在执行期才解析失败、或解析完成前就被叫停）时没有开始那张卡：照样发一张，
       * 只是没有任务说明——那时标题栏不摆摘要，原因与执行记录入口照摆。
       */
      const previous = cards.get(report.id);
      publish({
        ...(previous ?? {
          id: report.id,
          title: report.expert,
          expert: report.expert,
          childSessionId: options.childSessionIdOf(report.id),
        }),
        status: report.status,
        conclusion: report.summary,
        ...(report.reason === undefined ? {} : { reason: report.reason }),
      });
    },
    titleOf(subagentId) {
      return cards.get(subagentId)?.title;
    },
  };
}
