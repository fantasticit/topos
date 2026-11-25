import { defineWaterfall } from '../registry/events.js';
import type { ModelMessage } from '../session/types.js';

/** 输入和注入已落盘、请求尚未封印；策略只能提交日志，不得返回临时消息。 */
export interface ContextPreparationPayload {
  readonly runId: string;
  readonly sessionId: string;
  readonly windowTokens: number;
  readonly historyBudget: number;
  readonly staticTokens: number;
  readonly outputReserve: number;
  readonly toolNames: readonly string[];
  readonly retry: boolean;
  readonly messages: readonly ModelMessage[];
}
export const AGENT_PREPARE_CONTEXT = defineWaterfall<
  ContextPreparationPayload,
  Promise<{ readonly managed: boolean }>
>('agent', 'prepare-context');

export interface ContextBudgetReport {
  readonly method: 'conservative-v1';
  readonly historyTokens: number;
  readonly staticTokens: number;
  readonly outputReserve: number;
  readonly historyBudget: number | undefined;
  readonly totalReservedTokens: number;
  readonly unsizedBlobs: number;
}
