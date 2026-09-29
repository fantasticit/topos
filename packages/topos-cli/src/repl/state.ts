/**
 * 会话级状态（design D8 的 `repl/state.ts`）。
 *
 * 它攒的是**跨轮次仍然成立的事实**：跑了几轮、一共用了多少 token、上一轮怎么收的。
 * 单轮内的呈现状态（在飞的工具、未收尾的文本段）不在这里——那是 `render/model.ts`
 * 的活儿，攒到会话级就成了一份随轮数无限长大的东西。
 *
 * 累计量刻意做成**加法**而不是保留每轮的明细：明细会随轮数线性增长，而状态栏与
 * `/context` 要的只有一个和。真要看明细，会话日志里逐条都在。
 */
import type { RunSummary } from '../render/types.js';

const ZERO: RunSummary = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 0,
  wallMs: 0,
};

export interface ReplStateFacts {
  /** 本会话已完成的轮数（用户说过几句话）。 */
  readonly rounds: number;
  /** 累计用量。**四项分列**：缓存读写计价不同，合并后无法归因成本。 */
  readonly usage: RunSummary;
}

export interface ReplStateStore {
  readonly facts: ReplStateFacts;
  /** 记一轮的用量。 */
  record(usage: RunSummary): void;
  /** 会话换新（`/new`）后清账：新会话的用量不该从旧会话接着算。 */
  reset(): void;
}

function plus(left: RunSummary, right: RunSummary): RunSummary {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
    cacheWriteTokens: left.cacheWriteTokens + right.cacheWriteTokens,
    // 模型循环的轮数与"用户说了几句"不是一回事，两个都留着：
    // 前者是账单的分母，后者是人对这场对话长度的感觉。
    turns: left.turns + right.turns,
    wallMs: left.wallMs + right.wallMs,
    // 不求和：它说的是"最近一次请求有多大"，取新的那个（`RunSummary` 上写着为什么）。
    ...latestPeakOf(left, right),
  };
}

function latestPeakOf(left: RunSummary, right: RunSummary): { peakInputTokens?: number } {
  const peak = right.peakInputTokens ?? left.peakInputTokens;
  return peak === undefined ? {} : { peakInputTokens: peak };
}

export function createReplState(): ReplStateStore {
  let rounds = 0;
  let usage = ZERO;
  return {
    get facts(): ReplStateFacts {
      return { rounds, usage };
    },
    record(next: RunSummary): void {
      rounds += 1;
      usage = plus(usage, next);
    },
    reset(): void {
      rounds = 0;
      usage = ZERO;
    },
  };
}
