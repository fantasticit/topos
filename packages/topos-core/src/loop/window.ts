import { deriveMessages } from '../session/derive.js';
import { recoverUnavailableViews } from '../session/recover-views.js';
import { replaysReasoning, estimateContextTokens, estimateValueTokens } from '../model/index.js';
import { AGENT_REQUEST } from './events.js';
import { AGENT_PREPARE_CONTEXT } from './context-preparation.js';
import type { ModelMessage } from '../session/types.js';
import { replaceHistoricalToolOutputs } from '../session/replace-tool-outputs.js';
import { outputPolicyOf } from './tool-output.js';

import { estimateTokens, fitHistory, trimHistory } from './history.js';
import { note, type RunState } from './state.js';

function staticTokensOf(state: RunState): number {
  const schemas = state.finalizedForBudget ? [] : state.toolSchemas;
  return estimateValueTokens(schemas) + estimateValueTokens(state.options.metadata);
}

export function historyBudget(
  state: RunState,
  outputOverride = state.options.maxOutputTokens,
): number | undefined {
  const window = state.options.contextWindowTokens;
  if (window === undefined || !Number.isSafeInteger(window) || window <= 0) {
    return undefined;
  }
  const output = outputOverride ?? Math.min(4096, Math.ceil(window / 8));
  const overhead = staticTokensOf(state);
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
  if (state.contextManaged) {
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

export async function retryHistory(
  state: RunState,
  messages: readonly ModelMessage[],
  outputOverride = state.options.maxOutputTokens,
): Promise<readonly ModelMessage[] | undefined> {
  const budget = historyBudget(state, outputOverride);
  if (state.contextManaged && budget !== undefined) {
    const limit = Math.min(
      budget,
      Math.floor(
        estimateContextTokens(messages, replaysReasoning(state.options.thinking)).estimatedTokens *
          0.7,
      ),
    );
    await prepareWorkingSet(state, limit, true, outputOverride);
    const request = await state.assembler.assemble();
    const cost = estimateContextTokens(
      request.messages,
      replaysReasoning(state.options.thinking),
    ).estimatedTokens;
    if (cost > limit) {
      return undefined;
    }
    await observeContextRequest(state, request.messages, outputOverride);
    return request.messages;
  }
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
    estimate: (messages) =>
      estimateContextTokens(messages, replaysReasoning(state.options.thinking)).estimatedTokens,
  });
  if (result.stale === true) {
    await note(state, 'topos.history.receipt-stale', '会话已更新，本次将使用最新内容继续处理。');
  }
  if (result.committed > 0) {
    state.options.model.cache?.rebase();
  }
  if (result.unavailable.length > 0) {
    await note(
      state,
      'topos.history.receipt-unavailable',
      '部分历史工具输出的原件不可用，已保留现有内容。',
    );
  }
}

/** 仅自动改写授权策略接管预算；没有策略的宿主保持原有选择路径。 */
export async function prepareWorkingSet(
  state: RunState,
  budget = historyBudget(state),
  retry = false,
  outputOverride = state.options.maxOutputTokens,
): Promise<void> {
  const policy = await outputPolicyOf(state.options.bus, state.options.runId);
  const audience = { runId: state.options.runId };
  const recovered = await recoverUnavailableViews({
    log: state.options.log,
    audience,
    signal: state.options.signal,
    available: async (locator) => {
      if (policy.historicalReceipts !== true || policy.blobs === undefined) {
        return false;
      }
      try {
        return (await policy.blobs.stat(locator)) !== undefined;
      } catch {
        return false;
      }
    },
  });
  if (recovered > 0) {
    state.options.model.cache?.rebase();
  }
  if (budget === undefined || state.options.bus === undefined) {
    return;
  }
  const window = state.options.contextWindowTokens!;
  const output = outputOverride ?? Math.min(4096, Math.ceil(window / 8));
  const history = deriveMessages(state.options.log.sessionId, await state.options.log.records(), {
    audience,
  });
  const decision = await state.options.bus.run(
    AGENT_PREPARE_CONTEXT,
    {
      runId: state.options.runId,
      sessionId: state.options.log.sessionId,
      windowTokens: window,
      historyBudget: budget,
      outputReserve: output,
      staticTokens: staticTokensOf(state),
      toolNames: state.toolSchemas.map((tool) => tool.name),
      retry,
      messages: history.messages,
    },
    async () => ({ managed: false }),
  );
  state.contextManaged = decision.managed;
}

export async function contextFits(
  state: RunState,
  messages?: readonly ModelMessage[],
): Promise<boolean> {
  if (!state.contextManaged) {
    return true;
  }
  const budget = historyBudget(state);
  const history =
    messages ??
    deriveMessages(state.options.log.sessionId, await state.options.log.records(), {
      audience: { runId: state.options.runId },
    }).messages;
  if (
    budget === undefined ||
    estimateContextTokens(history, replaysReasoning(state.options.thinking)).estimatedTokens <=
      budget
  ) {
    return true;
  }
  state.failure = {
    code: 'MODEL_CONTEXT_OVERFLOW',
    message:
      '本次内容仍超过模型可用容量。请缩短本次输入后重试，或手动复制必要内容，新建会话后粘贴发送。',
    retryable: false,
  };
  return false;
}

/** 预算报告只记录口径与不确定性，不把估算冒充供应商分词结果。 */
export function contextBudgetReport(
  state: RunState,
  messages: readonly ModelMessage[],
  outputOverride = state.options.maxOutputTokens,
): import('./context-preparation.js').ContextBudgetReport {
  const estimate = estimateContextTokens(messages, replaysReasoning(state.options.thinking));
  const staticTokens = staticTokensOf(state);
  const window = state.options.contextWindowTokens ?? 0;
  const outputReserve = outputOverride ?? Math.min(4096, Math.ceil(window / 8));
  return {
    method: 'conservative-v1',
    historyTokens: estimate.estimatedTokens,
    staticTokens,
    outputReserve,
    historyBudget: historyBudget(state, outputOverride),
    totalReservedTokens: estimate.estimatedTokens + staticTokens + outputReserve,
    unsizedBlobs: estimate.unsizedBlobs,
  };
}

/** 输出扩大也使用同一台账，不把输入已经占用的额度再分给生成。 */
export function maximumOutputReserve(
  state: RunState,
  messages: readonly ModelMessage[],
): number | undefined {
  const window = state.options.contextWindowTokens;
  if (window === undefined || historyBudget(state) === undefined) {
    return undefined;
  }
  const report = contextBudgetReport(state, messages, 0);
  return Math.max(0, Math.floor(window * 0.85) - report.historyTokens - report.staticTokens);
}

/** 观察真实的当前请求，包括已记录回收后的超限重试，观察者没有否决权。 */
export async function observeContextRequest(
  state: RunState,
  messages: readonly ModelMessage[],
  outputOverride = state.options.maxOutputTokens,
): Promise<void> {
  if (state.options.bus === undefined) {
    return;
  }
  try {
    await state.options.bus.run(
      AGENT_REQUEST,
      {
        runId: state.options.runId,
        sessionId: state.options.log.sessionId,
        messages,
        budget: contextBudgetReport(state, messages, outputOverride),
      },
      async () => {},
    );
  } catch {
    /* 观察失败不改变运行。 */
  }
}
