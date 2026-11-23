/**
 * 历史裁剪（design D3 的「请求超限」策略）。
 *
 * 裁剪由**循环层**给，不是模型客户端自己动手：只有这一层知道哪些消息可以丢。
 * 客户端在那里瞎裁会造出模型看不懂的历史，而"看不懂"的表现不是报错，
 * 是模型开始胡言乱语——比直接失败难查得多。
 *
 * 两条约束：
 *
 *  - **系统提示词永远留着。** 丢掉它等于换了一个 agent。
 *  - **不能让裁剪后的第一条是工具结果。** 那是一条没有对应调用的孤儿，
 *    多数端点会直接拒绝整个请求，于是"裁剪后重试一次"必然失败，
 *    而失败原因看起来仍是上下文超限——一条会把人引到完全错误方向的线索。
 *
 * 裁剪是**一次性**的：`retry.ts` 的 `adapt-once` 保证同一次调用里只裁一次，
 * 裁完仍超限就终止。本函数因此不必考虑"越裁越短"的收敛问题。
 */
import type { ModelMessage } from '../session/types.js';

/** 粗估量包含结构开销，预留量由调用方按模型窗口确定。 */
export function estimateTokens(value: unknown): number {
  return Math.ceil(Buffer.byteLength(JSON.stringify(value), 'utf8') / 3);
}

/**
 * 只省略完整的旧工具事务，保留用户原文与当前输入之后最新一批工具结果。
 * 返回日志投影的原有对象，省略的序号可用于重放。
 */
export function fitHistory(
  messages: readonly ModelMessage[],
  limit: number,
): readonly ModelMessage[] {
  const weights = messages.map((message) => 5 + estimateTokens(message.content));
  let total = weights.reduce((sum, cost) => sum + cost, 0);
  if (total <= limit) {
    return messages;
  }
  const removed = new Set<ModelMessage>();
  const endOfHistory = trimBoundary(messages);
  for (let index = 0; index < endOfHistory && total > limit; index += 1) {
    const message = messages[index];
    if (message?.role !== 'assistant') {
      continue;
    }
    const calls = message.content.flatMap((block) =>
      block.kind === 'tool_use' ? [block.callId] : [],
    );
    if (calls.length === 0) {
      continue;
    }
    const end = matchingResultsEnd(messages, index + 1, calls);
    if (end === undefined) {
      continue;
    }
    for (let part = index; part < end; part += 1) {
      removed.add(messages[part]!);
      total -= weights[part]!;
    }
    index = end - 1;
  }
  return removed.size === 0 ? messages : messages.filter((message) => !removed.has(message));
}

function trimBoundary(messages: readonly ModelMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.origin.sourceType === 'user.message') {
      break;
    }
    if (
      message?.role === 'assistant' &&
      message.content.some((block) => block.kind === 'tool_use')
    ) {
      return index;
    }
  }
  return messages.length;
}

function matchingResultsEnd(
  messages: readonly ModelMessage[],
  start: number,
  calls: readonly string[],
): number | undefined {
  const pending = new Set(calls);
  let end = start;
  for (; messages[end]?.role === 'tool'; end++) {
    const results = messages[end]?.content.filter((block) => block.kind === 'tool_result') ?? [];
    if (results.length === 0 || results.some((result) => !pending.delete(result.callId))) {
      return undefined;
    }
  }
  return pending.size === 0 ? end : undefined;
}

/** 裁到只剩这么几条就别再裁了：再少模型连自己刚做过什么都看不到。 */
const MIN_KEPT = 2;

export function trimHistory(
  messages: readonly ModelMessage[],
): readonly ModelMessage[] | undefined {
  const hasSystem = messages[0]?.role === 'system';
  const head = hasSystem ? messages.slice(0, 1) : [];
  const body = hasSystem ? messages.slice(1) : messages;
  if (body.length <= MIN_KEPT) {
    return undefined;
  }

  let cut = Math.max(1, Math.floor(body.length / 2));
  while (cut < body.length && body[cut]?.role === 'tool') {
    cut += 1;
  }
  if (cut >= body.length) {
    return undefined;
  }

  const trimmed = [...head, ...body.slice(cut)];
  // 没真的变短就返回 undefined：客户端据此判定"裁不动"并立即终止，
  // 而不是拿一份一模一样的历史再发一遍。
  return trimmed.length >= messages.length ? undefined : trimmed;
}
