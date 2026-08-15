/**
 * 遮蔽边界：把一个候选序号挪到**不会切断工具调用与结果配对**的位置。
 *
 * 这不是洁癖。模型历史里出现一条没有对应 `tool_use` 的 `tool_result`，端点会拒绝
 * **整个请求**——不是少一段上下文，是这一轮彻底发不出去，而且失败点离压缩已经很远，
 * 排查时几乎不会有人想到是几十条消息之前的一次压缩切错了地方。
 *
 * **往回退，不往前推。** 两个理由：
 *
 *  1. **往前推有一种情况根本不安全**：调用已经发出、结果还没写进日志（正在执行中）。
 *     先遮蔽调用，等结果落盘时它的序号必然大于摘要的序号，于是活下来——一条凭空冒出
 *     的孤儿结果，而且是**将来**才出现的，压缩当时的投影里看不到。
 *  2. **往前推会吃掉调用方要求保留的近期窗口**。遮蔽范围只允许缩小：缩小顶多是这次
 *     少省了几条消息，扩大则可能把刚刚发生的、策略明确想留下的上下文一并抹掉。
 */
import type { SessionEvent } from '../session/types.js';
import type { StoredRecord } from '../store/types.js';

/** 一次「助手发起调用 → 结果全部落盘」的跨度。 */
interface CallSpan {
  /** 助手消息所在序号。 */
  readonly startSeq: number;
  /** 全部结果里最大的序号；有结果尚未落盘时为 `Infinity`。 */
  readonly closeSeq: number;
}

function collectSpans(records: readonly StoredRecord<SessionEvent>[]): readonly CallSpan[] {
  const resultSeq = new Map<string, number>();
  for (const record of records) {
    // 只认**第一条**结果：重复回填的结果不该让跨度无限延长。
    if (record.value.type === 'tool.result' && !resultSeq.has(record.value.callId)) {
      resultSeq.set(record.value.callId, record.seq);
    }
  }

  const spans: CallSpan[] = [];
  for (const record of records) {
    const event = record.value;
    if (event.type !== 'assistant.message' || (event.toolCalls ?? []).length === 0) {
      continue;
    }
    let closeSeq = record.seq;
    for (const call of event.toolCalls ?? []) {
      closeSeq = Math.max(closeSeq, resultSeq.get(call.callId) ?? Number.POSITIVE_INFINITY);
    }
    spans.push({ startSeq: record.seq, closeSeq });
  }
  return spans;
}

/**
 * 把候选遮蔽序号解析成实际遮蔽序号。
 *
 * @returns 实际可遮蔽到的序号；`0` 表示没有任何东西可以安全遮蔽。
 */
export function resolveMaskBoundary(
  records: readonly StoredRecord<SessionEvent>[],
  candidateSeq: number,
): number {
  const lastSeq = records.at(-1)?.seq ?? 0;
  let boundary = Math.min(Math.max(Math.trunc(candidateSeq), 0), lastSeq);
  const spans = collectSpans(records);

  // 逐次回退到不再有跨界配对为止。每轮 boundary 严格变小且有下界 0，必然终止。
  for (;;) {
    const straddling = spans.filter(
      (span) => span.startSeq <= boundary && span.closeSeq > boundary,
    );
    if (straddling.length === 0) {
      return boundary;
    }
    boundary = Math.min(...straddling.map((span) => span.startSeq - 1));
    if (boundary <= 0) {
      return 0;
    }
  }
}
