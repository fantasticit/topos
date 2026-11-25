/**
 * 循环的四个拦截点（design D1，spec「拦截点」）。
 *
 * ```
 * turn/start
 *   → agent/pre-step              请求前：可改写或拒绝本次输入
 *      … 认领到的输入落盘 …
 *      → agent/request            请求已装配、即将发出：只许看，不许改
 *      step/start … 模型请求 …
 *      → capability/tools.pre-execute    工具执行前
 *         tools/execute
 *      → capability/tools.post-execute   工具执行后
 *      step/end
 *   → agent/turn-stopping         轮次终止
 * turn/end
 * ```
 *
 * 五个点**全部是瀑布事件**：拦截器拿到 `next()`，不调用即中断链条。
 * 各类上下文注入、上下文临近提醒都挂在这里，**不动主循环一行**。
 *
 * **`agent/pre-step` 与 `agent/request` 为什么是两个点，不是一个**：
 * 前者必须派发在输入落盘**之前**（拦截器要能改写、拒绝本次输入，改写后的那一份
 * 才是要落盘的），后者要的恰恰是落盘**之后**的那一份（"这一步实际发出去的是什么"）。
 * 同一个时刻满足不了这两个相反的要求，于是拆成两个——**不是把顺序调过来**。
 * 调顺序的话，要么拦截器改不动输入，要么估算又漏掉本步刚认领的那一段
 * （实测：一句 78,644 字的话，本轮只估出系统提示词那 9,244 token）。
 *
 * 两处口径要写死：
 *
 *  - **`agent/turn-stopping` 不能否决轮次终止。** 它是瀑布（拦截器可以不委托，
 *    从而跳过后续环节与默认处理），但轮次照样结束——终止的判断已经做出，
 *    这里给的是"结束前最后插一句话"的机会，不是投票权。design 把它标成
 *    「串行，无委托」，而 spec 又要求全部拦截点采用需显式委托的语义；
 *    取瀑布并禁止它改变终止结果，是同时满足两者的唯一读法。
 *  - **域的选择**：`registry` 只有 `session` / `agent` / `capability` 三域，
 *    且会话域禁止瀑布。工具执行前后挂 `capability`（它接的是能力接缝上的策略），
 *    步与轮次挂 `agent`（它们携带的是在飞的 agent）。
 */
import { defineWaterfall, type WaterfallEventDefinition } from '../registry/events.js';
import type { ModelMessage, SessionId, ToolCallRecord } from '../session/types.js';
import type { ToolResult } from '../tools/types.js';

import type { StepClaim, ToolCallOutcome, TurnOutcome } from './types.js';

// ── 请求前 ────────────────────────────────────────────────────────────────

export interface PreStepPayload {
  readonly runId: string;
  readonly sessionId: SessionId;
  readonly turnIndex: number;
  /** 本轮里的第几步（从 0 起）。 */
  readonly stepIndex: number;
  /** 本步认领到的输入。 */
  readonly claim: StepClaim;
  /** 上一步是否欠着工具结果——欠着时空认领是正常的，不算"空轮次"。 */
  readonly owesTools: boolean;
}

/**
 * 拦截器的裁决。
 *
 * `proceed` 携带的 `claim` **可以是改写后的**：改写的结果会照常追加进会话日志，
 * 因此「模型可见即已记录」对改写后的内容同样成立——拦截器没有旁路可走。
 */
export type PreStepDecision =
  | { readonly kind: 'proceed'; readonly claim: StepClaim }
  | { readonly kind: 'reject'; readonly reason: string };

export const AGENT_PRE_STEP: WaterfallEventDefinition<
  PreStepPayload,
  Promise<PreStepDecision>
> = defineWaterfall<PreStepPayload, Promise<PreStepDecision>>('agent', 'pre-step');

// ── 请求已装配、即将发出 ──────────────────────────────────────────────────

export interface RequestPayload {
  readonly budget?: import('./context-preparation.js').ContextBudgetReport;
  readonly runId: string;
  readonly sessionId: SessionId;
  /**
   * **这一步真正要发出去的那一份历史，一字不差**。
   *
   * 它不是"再去读一遍日志"的替代品，而是那件事的正解：拦截器自己去投影，得到的
   * 是它读那一刻的日志，与实际发出的那一份之间没有任何机制保证相等；这里给的
   * 就是同一个数组对象。
   *
   * 它已经过了「模型可见即已记录」那道关卡（`session/request.ts` 的装配器），
   * 因此拦截器拿到的每一条都带着自己的出身序号，指得回日志。
   */
  readonly messages: readonly ModelMessage[];
}

/**
 * 请求即将发出。**拦截器改变不了这次请求**——它没有返回值可改，也拿不到可写的引用。
 *
 * 这是刻意的：要改内容的东西（注入、压缩、改写输入）全部属于 `agent/pre-step`，
 * 因为改完还要落盘，而「模型可见即已记录」不给任何旁路。到了这里，请求已经封印、
 * 已经过了不变量校验，再让人改就等于在关卡之后开一个后门。
 *
 * 它存在的理由只有一条：**有些事只有在"输入已经落盘"之后才算得准**——
 * 窗口用量的事前估算是第一个，也是它被拆出来的原因。
 */
export const AGENT_REQUEST: WaterfallEventDefinition<
  RequestPayload,
  Promise<void>
> = defineWaterfall<RequestPayload, Promise<void>>('agent', 'request');

// ── 工具执行前后 ──────────────────────────────────────────────────────────

export interface ToolPreExecutePayload {
  readonly runId: string;
  readonly call: ToolCallRecord;
  /** 审批冻结后的参数（未触发审批时即原参数）。**执行用的就是它**。 */
  readonly input: unknown;
}

/**
 * 执行前的裁决。
 *
 * `substitute` 让拦截器**直接给出结果而不执行**（缓存命中、干跑模式、
 * 把某类调用交给别的执行面）；`deny` 则是策略层面的拒绝，与用户审批的拒绝
 * 走同一个结局（`rejected`），因为对模型而言两者是同一件事：这条路走不通。
 */
export type ToolPreDecision =
  | { readonly kind: 'proceed' }
  | { readonly kind: 'deny'; readonly reason: string }
  | { readonly kind: 'substitute'; readonly result: ToolResult };

export const TOOLS_PRE_EXECUTE: WaterfallEventDefinition<
  ToolPreExecutePayload,
  Promise<ToolPreDecision>
> = defineWaterfall<ToolPreExecutePayload, Promise<ToolPreDecision>>(
  'capability',
  'tools.pre-execute',
);

export interface ToolPostExecutePayload {
  readonly runId: string;
  readonly call: ToolCallRecord;
  readonly outcome: ToolCallOutcome;
}

/** 执行后的链条可以改写结局（脱敏、截断、补充说明）。 */
export const TOOLS_POST_EXECUTE: WaterfallEventDefinition<
  ToolPostExecutePayload,
  Promise<ToolCallOutcome>
> = defineWaterfall<ToolPostExecutePayload, Promise<ToolCallOutcome>>(
  'capability',
  'tools.post-execute',
);

// ── 轮次终止 ──────────────────────────────────────────────────────────────

export interface TurnStoppingPayload {
  readonly runId: string;
  readonly sessionId: SessionId;
  readonly turnIndex: number;
  readonly steps: number;
  readonly outcome: TurnOutcome;
}

/**
 * 轮次即将结束。**拦截器改变不了这个结果**（见文件头），
 * 它能做的是在轮次关闭前追加记录、落条目、发通知。
 */
export const AGENT_TURN_STOPPING: WaterfallEventDefinition<
  TurnStoppingPayload,
  Promise<void>
> = defineWaterfall<TurnStoppingPayload, Promise<void>>('agent', 'turn-stopping');
