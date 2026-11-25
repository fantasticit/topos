/** 稀疏编辑仅允许替换闭合工具事务的结果正文；原始事实始终保留。 */
import type { StoredRecord } from '../store/types.js';

import { canonicalSessionEventDigest } from './projection-materialization.js';
import type { SessionEvent } from './types.js';

export interface ToolOutputReceipt {
  readonly targetSeq: number;
  readonly targetDigest: string;
  readonly path: 'output';
  readonly output: string;
  readonly locator: string;
  readonly bytes: number;
  /** 旧日志没有执行原件时，只保存已记录正文，不声称恢复完整执行输出。 */
  readonly sourceKind: 'recorded-body' | 'full-output';
}

export interface ToolOutputReceiptsEvent {
  readonly type: 'session.tool-output-receipts';
  readonly at?: number;
  readonly durationMs?: number;
  readonly version: 1;
  readonly sourceSessionId: string;
  readonly baseThroughSeq: number;
  readonly audience?: Readonly<Record<string, string>>;
  readonly receipts: readonly ToolOutputReceipt[];
}

export class ToolOutputReceiptError extends Error {
  constructor(
    message: string,
    readonly code: 'STALE_BASE' | 'INVALID_RECEIPT' = 'INVALID_RECEIPT',
  ) {
    super(message);
    this.name = 'ToolOutputReceiptError';
  }
}

function fail(): never {
  throw new ToolOutputReceiptError('工具正文收据的来源、水位、恢复引用或编辑范围无效。');
}

/** 只有无歧义调用身份且整个调用批次已闭合的结果才可替换。 */
export function closedToolResultSeqs(records: readonly StoredRecord<SessionEvent>[]): Set<number> {
  const calls = new Map<string, { name: string; batch: Set<string>; results: number[] }>();
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  const completed: Array<{ ids: Set<string>; results: number[] }> = [];
  for (const { seq, value } of records) {
    if (value.type === 'assistant.message' && value.toolCalls !== undefined) {
      const batch = new Set(value.toolCalls.map((call) => call.callId));
      const results: number[] = [];
      for (const call of value.toolCalls) {
        if (seen.has(call.callId)) {
          ambiguous.add(call.callId);
        }
        seen.add(call.callId);
        calls.set(call.callId, { name: call.name, batch, results });
      }
      completed.push({ ids: new Set(batch), results });
    } else if (value.type === 'tool.result') {
      const call = calls.get(value.callId);
      if (call === undefined || call.name !== value.name) {
        if (seen.has(value.callId)) {
          ambiguous.add(value.callId);
        }
        continue;
      }
      call.results.push(seq);
      call.batch.delete(value.callId);
      calls.delete(value.callId);
    }
  }
  const eligible = new Set<number>();
  for (const batch of completed) {
    if ([...batch.ids].some((id) => calls.has(id) || ambiguous.has(id))) {
      continue;
    }
    if (batch.results.length !== batch.ids.size) {
      continue;
    }
    batch.results.forEach((seq) => eligible.add(seq));
  }
  return eligible;
}

/** 最新一次交互之后的结果属于当前现场，尚不是可替换历史。 */
export function historicalToolResultSeqs(
  records: readonly StoredRecord<SessionEvent>[],
): Set<number> {
  let boundary = 0;
  for (const { seq, value } of records) {
    if (value.type === 'user.message' || value.type === 'assistant.message') {
      boundary = seq;
    }
  }
  const closed = closedToolResultSeqs(records);
  const closedBeforeInteraction = closedToolResultSeqs(records.filter(({ seq }) => seq < boundary));
  return new Set([...closedBeforeInteraction].filter((seq) => closed.has(seq)));
}

function assertRecovery(
  receipt: ToolOutputReceipt,
  target: Extract<SessionEvent, { type: 'tool.result' }>,
): void {
  if (
    typeof receipt.output !== 'string' ||
    typeof receipt.locator !== 'string' ||
    receipt.locator.length === 0 ||
    !Number.isSafeInteger(receipt.bytes) ||
    receipt.bytes < 0 ||
    !['recorded-body', 'full-output'].includes(receipt.sourceKind)
  ) {
    fail();
  }
  if (
    receipt.sourceKind === 'full-output' &&
    (receipt.locator !== target.locator ||
      (target.bytes !== undefined && receipt.bytes !== target.bytes))
  ) {
    fail();
  }
  if (
    receipt.sourceKind === 'recorded-body' &&
    receipt.bytes !== new TextEncoder().encode(target.output).byteLength
  ) {
    fail();
  }
}

function validAudience(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.values(value).every((entry) => typeof entry === 'string'))
  );
}

export function validateToolOutputReceipts(
  event: ToolOutputReceiptsEvent,
  before: readonly StoredRecord<SessionEvent>[],
  sessionId: string,
): void {
  if (event.baseThroughSeq !== (before.at(-1)?.seq ?? 0)) {
    throw new ToolOutputReceiptError('收据草案的基准水位已过期。', 'STALE_BASE');
  }
  if (
    event.version !== 1 ||
    !validAudience(event.audience) ||
    event.sourceSessionId !== sessionId ||
    !Array.isArray(event.receipts) ||
    event.receipts.length === 0
  ) {
    fail();
  }
  const closed = historicalToolResultSeqs(before);
  const bySeq = new Map(before.map((record) => [record.seq, record.value]));
  const targets = new Set<number>();
  for (const receipt of event.receipts) {
    const target = bySeq.get(receipt.targetSeq);
    if (
      receipt.path !== 'output' ||
      target?.type !== 'tool.result' ||
      !closed.has(receipt.targetSeq) ||
      targets.has(receipt.targetSeq) ||
      canonicalSessionEventDigest(target) !== receipt.targetDigest
    ) {
      fail();
    }
    assertRecovery(receipt, target);
    targets.add(receipt.targetSeq);
  }
}

/** 旧派生给种子整体移位，但未知收据未重绑；即使复用会话标识也不得误应用。 */
export function isUnrebasedForkReceipt(
  record: StoredRecord<SessionEvent>,
  records: readonly StoredRecord<SessionEvent>[],
): boolean {
  const first = records[0]?.value;
  return (
    first?.type === 'session.forked' &&
    record.seq > 1 &&
    record.seq <= first.seedCount + 1 &&
    record.value.type === 'session.tool-output-receipts' &&
    record.value.baseThroughSeq !== record.seq - 1
  );
}

/** 新写入必须严格校验；已有旧派生记录不带当前会话身份，读取时安全退回原文。 */
export function assertToolOutputReceiptBatch(
  sessionId: string,
  before: readonly StoredRecord<SessionEvent>[],
  batch: readonly SessionEvent[],
): void {
  if (!batch.some((event) => event.type === 'session.tool-output-receipts')) {
    return;
  }
  const prefix = [...before];
  const fork =
    before.length === 0 &&
    batch[0]?.type === 'session.forked' &&
    batch[0].seedCount === batch.length - 1;
  for (const event of batch) {
    if (event.type === 'session.tool-output-receipts') {
      const inherited =
        fork &&
        (event.sourceSessionId !== sessionId ||
          isUnrebasedForkReceipt({ seq: (prefix.at(-1)?.seq ?? 0) + 1, value: event }, prefix));
      if (!inherited) {
        validateToolOutputReceipts(event, prefix, sessionId);
      }
    }
    prefix.push({ seq: (prefix.at(-1)?.seq ?? 0) + 1, value: event });
  }
}
