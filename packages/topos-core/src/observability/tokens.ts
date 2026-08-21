/**
 * token 小计的构造与相加。
 *
 * 单独一个文件，是因为它有两个消费者（`inspect.ts` 与 `replay.ts`），而
 * `TokenTotals.runs` 的语义（**有记账的运行条数**，`0` 即「没有数据」而非「烧了零」）
 * 是 design D8 的落点：各写一份加法的下场是某一处把缺席读成 0，而那个数字看着完全正常。
 */
import type { Usage } from '../protocol/events.js';

import type { TokenTotals } from './types.js';

/** **不是「一次零消耗的运行」**：`runs === 0` 的含义是这段日志里一条记账都没有。 */
export const ZERO_TOKENS: TokenTotals = {
  runs: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** 把一条 `run.settled` 的用量并进小计，顺带把「有记账的运行」加一。 */
export function addUsage(totals: TokenTotals, usage: Usage): TokenTotals {
  return {
    runs: totals.runs + 1,
    inputTokens: totals.inputTokens + usage.inputTokens,
    outputTokens: totals.outputTokens + usage.outputTokens,
    cacheReadTokens: totals.cacheReadTokens + usage.cacheReadTokens,
    cacheWriteTokens: totals.cacheWriteTokens + usage.cacheWriteTokens,
  };
}

export function addTokens(left: TokenTotals, right: TokenTotals): TokenTotals {
  return {
    runs: left.runs + right.runs,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
    cacheWriteTokens: left.cacheWriteTokens + right.cacheWriteTokens,
  };
}
