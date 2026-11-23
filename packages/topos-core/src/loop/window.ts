import type { ModelMessage } from '../session/types.js';
import { spillText, truncatedHeadOf } from '../store/spill.js';
import type { ToolResult } from '../tools/types.js';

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

export async function outputForHistory(
  state: RunState,
  result: ToolResult,
  batchSize: number,
): Promise<ToolResult> {
  const window = state.options.contextWindowTokens;
  const blobs = state.options.toolContext?.blobs;
  if (window === undefined || !Number.isSafeInteger(window) || window <= 0 || blobs === undefined) {
    return result;
  }
  // 一批并行调用共用输出额度，单条结果仍受原来的上限约束。
  const limit = Math.max(128, Math.min(24_000, Math.floor(window / Math.max(8, 3 * batchSize))));
  if (result.output.length <= limit) {
    return result;
  }

  const previewLimit = Math.floor(limit * 0.7);
  const head = truncatedHeadOf(result.output, previewLimit);
  if (result.locator !== undefined) {
    return {
      ...result,
      output: `${head}\n[输出已缩短，完整输出引用：${result.locator}。可按需缩小原工具的查询范围。]`,
      truncated: true,
    };
  }
  try {
    const saved = await spillText(blobs, result.output, { limit: previewLimit, marker: false });
    if (saved.truncated) {
      const tail = result.output.slice(-(limit - previewLimit)).replace(/^[\uDC00-\uDFFF]/u, '');
      return {
        ...result,
        output: `${head}\n[中间输出已缩短，完整输出引用：${saved.locator}]\n${tail}`,
        locator: saved.locator,
        bytes: saved.bytes,
        truncated: true,
      };
    }
    return result;
  } catch {
    return {
      ...result,
      output: `${head}\n[输出已缩短，完整内容未能保存。可缩小原工具的查询范围重试。]`,
      truncated: true,
    };
  }
}
