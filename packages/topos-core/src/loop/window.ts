import type { ModelMessage } from '../session/types.js';
import { replaceHistoricalToolOutputs } from '../session/replace-tool-outputs.js';
import { outputPolicyOf } from './tool-output.js';

import { estimateTokens, fitHistory, trimHistory } from './history.js';
import { note, type RunState } from './state.js';

export function historyBudget(state: RunState): number | undefined {
  const window = state.options.contextWindowTokens;
  if (window === undefined || !Number.isSafeInteger(window) || window <= 0) {
    return undefined;
  }
  const output = state.options.maxOutputTokens ?? Math.min(4096, Math.ceil(window / 8));
  const overhead = estimateTokens([state.toolSchemas, state.options.metadata]);
  return Math.max(0, Math.floor(window * 0.85) - output - overhead);
}

export async function historyForRequest(
  state: RunState,
  logged: readonly ModelMessage[],
): Promise<readonly ModelMessage[]> {
  const budget = historyBudget(state);
  if (budget === undefined) {
    return logged;
  }
  const selected = fitHistory(logged, budget);
  const kept = new Set(selected);
  const omitted = logged.filter((message) => !kept.has(message)).map(({ origin }) => origin.seq);
  const key = omitted.join(',');
  if (key !== state.windowOmissions) {
    state.options.model.cache?.rebase();
    state.windowOmissions = key;
  }
  if (omitted.length > 0) {
    await note(state, 'topos.model.window-trimmed', `本次模型请求省略的会话序号：${key}。`);
  }
  return selected;
}

export function retryHistory(
  state: RunState,
  messages: readonly ModelMessage[],
): readonly ModelMessage[] | undefined {
  const budget = historyBudget(state);
  if (budget === undefined) {
    return trimHistory(messages);
  }
  return fitHistory(messages, Math.min(budget, Math.floor(estimateTokens(messages) / 2)));
}

/** 输入和注入落盘后、封印请求前，先尝试回收正文，再决定是否省略完整事务。 */
export async function prepareHistoryReceipts(state: RunState): Promise<void> {
  const policy = await outputPolicyOf(state.options.bus, state.options.runId);
  const budget = historyBudget(state);
  if (policy.historicalReceipts !== true || policy.blobs === undefined || budget === undefined) {
    return;
  }
  const result = await replaceHistoricalToolOutputs({
    log: state.options.log,
    blobs: policy.blobs,
    budget,
    audience: { runId: state.options.runId },
    signal: state.options.signal,
    estimate: estimateTokens,
  });
  if (result.stale === true) {
    await note(
      state,
      'topos.history.receipt-stale',
      '历史工具正文整理期间收到新记录，已丢弃过期草案并保留完整尾部。',
    );
  }
  if (result.committed > 0) {
    state.options.model.cache?.rebase();
  }
  if (result.unavailable.length > 0) {
    await note(
      state,
      'topos.history.receipt-unavailable',
      `历史工具正文保留原表示，无法读取的来源序号：${result.unavailable.join(',')}。`,
    );
  }
}
