/**
 * 循环的四个拦截点（design D1，spec「拦截点」）。
 *
 * ```
 * turn/start
 *   → agent/pre-step              请求前：可改写或拒绝本次输入
 *      step/start … 模型请求 …
 *      → capability/tools.pre-execute    工具执行前
 *         tools/execute
 *      → capability/tools.post-execute   工具执行后
 *      step/end
 *   → agent/turn-stopping         轮次终止
 * turn/end
 * ```
 *
 * 四个点**全部是瀑布事件**：拦截器拿到 `next()`，不调用即中断链条。
 * 工作项注入、记忆注入、上下文临近提醒将来都挂在这里，**不动主循环一行**。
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
import type { SessionId, ToolCallRecord } from '../session/types.js';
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
 * 它能做的是在轮次关闭前追加记录、落工作项、发通知。
 */
export const AGENT_TURN_STOPPING: WaterfallEventDefinition<
  TurnStoppingPayload,
  Promise<void>
> = defineWaterfall<TurnStoppingPayload, Promise<void>>('agent', 'turn-stopping');
