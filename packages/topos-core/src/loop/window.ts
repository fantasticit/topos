import type { ModelMessage } from '../session/types.js';

import { estimateTokens, fitHistory, trimHistory } from './history.js';
import { note, type RunState } from './state.js';

function historyBudget(state: RunState): number | undefined {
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
