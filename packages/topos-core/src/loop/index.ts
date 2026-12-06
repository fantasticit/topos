/**
 * `src/loop/` —— agent 循环（design D1 / D3 / D6 / D9）。
 *
 * 划分：
 *  - `types.ts`     turn/step 的词汇、运行选项与结果；
 *  - `events.ts`    四个拦截点（请求前、工具执行前后、轮次终止），全部是瀑布事件；
 *  - `failure.ts`   **工具失败的三类分流**——循环对三类的处置必须不同；
 *  - `history.ts`   上下文超限时的历史裁剪（只有这一层知道哪些消息能丢）；
 *  - `pipeline.ts`  并行工具执行 + 审批 + 写冲突退化为串行；
 *  - `state.ts`     一次运行的可变状态；
 *  - `terminal.ts`  终态闭锁：**每次运行恰好一个终态事件**；
 *  - `step.ts` / `turn.ts` / `run.ts`  三级主流程。
 *
 * 包入口 `src/index.ts` 转出本桶的**类型、常量、拦截点定义与三类分流表**，
 * 但**不转出 `runAgentLoop`**：起一次运行属于装配，而装配只发生在组合根
 * （与 `createLocal*` / `createNode*` 同一条界线）。反过来，拦截点与分流表必须出包，
 * 否则宿主既挂不上条目注入，也只能靠匹配错误文案去判断一次运行为什么终止。
 */
export type { ToolFailureClass, LoopErrorCode } from './failure.js';
export {
  DEFAULT_MAX_RUN_FIXED_FAILURES,
  DEFAULT_MAX_TRUNCATED_TOOL_STEPS,
  LOOP_ERROR_CODES,
  NOT_INVOCABLE_EXIT_CODES,
  RUN_FIXED_FAILURE_CODES,
  TOOL_FAILURE_CLASSES,
  TOOL_FAILURE_CLASSIFICATION,
  classifyToolFailure,
  countsAgainstBudget,
  countsAgainstRetryBudget,
  isFatalFailure,
  isRunFixedFailure,
} from './failure.js';

export type {
  PreStepDecision,
  PreStepPayload,
  RequestPayload,
  ToolPostExecutePayload,
  ToolPreDecision,
  ToolPreExecutePayload,
  TurnStoppingPayload,
} from './events.js';
export {
  AGENT_PRE_STEP,
  AGENT_REQUEST,
  AGENT_TURN_STOPPING,
  TOOLS_POST_EXECUTE,
  TOOLS_PRE_EXECUTE,
} from './events.js';

export { trimHistory } from './history.js';

export type { InlineMediaCache, InlineMediaOptions } from './inline-media.js';
export {
  DEFAULT_INLINE_IMAGE_BUDGET_BYTES,
  replayInlineMedia,
  resolveInlineMedia,
} from './inline-media.js';

/** 缺省的一次性认领源。组合根要把别的源接在它后面（`composition/member-claim.ts`）。 */
export { oneShotClaim } from './state.js';

export type { TerminalGate } from './terminal.js';
export { createTerminalGate } from './terminal.js';

export type { ToolDispatchOptions } from './pipeline.js';
export { dispatchToolCalls, planLanes } from './pipeline.js';

export type {
  AgentEventSink,
  ClaimedEvent,
  ClaimSource,
  SteerSource,
  LoopRunOptions,
  LoopRunResult,
  LoopToolDeferral,
  StepClaim,
  ToolCallOutcome,
  ToolKindResolver,
  TurnOutcome,
  TurnRecord,
} from './types.js';
export {
  DEFAULT_MAX_RETRYABLE_FAILURES,
  DEFAULT_MAX_TOOL_FAILURES,
  DEFAULT_MAX_TURNS,
  DEFAULT_TOOL_KINDS,
  DEGRADATION_NOTICE_CODES,
  TURN_NOTICE_CODES,
  TURN_OUTCOMES,
  defaultToolKind,
} from './types.js';

export { runAgentLoop } from './run.js';
export { runToolDefinitionOf } from './tool-advertising.js';

export type {
  ToolPresentationMaterializationSnapshot,
  ToolPresentationMaterializationStatus,
  ToolPresentationRecoveryOptions,
} from './presentation-materialization.js';
export {
  recoverPendingToolPresentations,
  toolPresentationMaterializationSnapshot,
} from './presentation-materialization.js';
