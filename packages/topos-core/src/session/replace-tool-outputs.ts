/** 在请求封印之前持久提交历史工具正文收据；不修改传给模型的消息数组。 */
import type { BlobStore } from '../store/types.js';

import { deriveMessages } from './derive.js';
import type { SessionLog } from './log.js';
import { canonicalSessionEventDigest } from './projection-materialization.js';
import {
  historicalToolResultSeqs,
  ToolOutputReceiptError,
  type ToolOutputReceipt,
} from './tool-output-receipts.js';
import type { ModelMessage, ToolResultEvent } from './types.js';

type EstimatedMessage = Pick<ModelMessage, 'role' | 'content'>;

export interface ReplaceToolOutputsOptions {
  readonly log: SessionLog;
  readonly blobs: BlobStore;
  readonly budget: number;
  readonly keepRecent?: number | undefined;
  readonly audience?: Readonly<Record<string, string>> | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly estimate: (messages: readonly EstimatedMessage[]) => number;
}

export interface ToolOutputReplacement {
  readonly stale?: true;
  readonly committed: number;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  readonly unavailable: readonly number[];
}

async function receiptOf(
  seq: number,
  event: ToolResultEvent,
  blobs: BlobStore,
): Promise<ToolOutputReceipt | undefined> {
  try {
    const full = event.locator === undefined ? undefined : await blobs.stat(event.locator);
    // 已有执行原件引用失效时保留原预览，不用预览冒充执行原件。
    if (
      event.locator !== undefined &&
      (full === undefined || (event.bytes !== undefined && full.bytes !== event.bytes))
    ) {
      return undefined;
    }
    const saved = full ?? (await blobs.put(new TextEncoder().encode(event.output)));
    const sourceKind = full === undefined ? 'recorded-body' : 'full-output';
    const scope = sourceKind === 'recorded-body' ? '日志正文' : '完整输出';
    return {
      targetSeq: seq,
      targetDigest: canonicalSessionEventDigest(event),
      path: 'output',
      output: `[历史工具结果已收存；${scope}引用：${saved.locator}，${saved.bytes} 字节。]`,
      ...saved,
      sourceKind,
    };
  } catch {
    return undefined;
  }
}

async function commitReceipts(
  options: ReplaceToolOutputsOptions,
  throughSeq: number,
  receipts: readonly ToolOutputReceipt[],
): Promise<boolean> {
  try {
    await options.log.append(
      [
        {
          type: 'session.tool-output-receipts',
          version: 1,
          sourceSessionId: options.log.sessionId,
          baseThroughSeq: throughSeq,
          receipts,
        },
      ],
      { signal: options.signal },
    );
  } catch (error) {
    if (!(error instanceof ToolOutputReceiptError) || error.code !== 'STALE_BASE') {
      throw error;
    }
    return false;
  }
  return true;
}

export async function replaceHistoricalToolOutputs(
  options: ReplaceToolOutputsOptions,
): Promise<ToolOutputReplacement> {
  const estimate = options.estimate;
  const records = await options.log.records();
  const history = deriveMessages(
    options.log.sessionId,
    records,
    options.audience === undefined ? {} : { audience: options.audience },
  );
  const tokensBefore = estimate(history.messages);
  let tokensAfter = tokensBefore;
  const unavailable: number[] = [];
  const receipts: ToolOutputReceipt[] = [];
  if (!Number.isFinite(options.budget) || options.budget <= 0 || tokensBefore <= options.budget) {
    return { committed: 0, tokensBefore, tokensAfter, unavailable };
  }
  const closed = historicalToolResultSeqs(records);
  const bySeq = new Map(records.map((record) => [record.seq, record.value]));
  const keep = options.keepRecent ?? 10;
  const candidates = history.messages.slice(0, Math.max(0, history.messages.length - keep));
  for (const message of candidates) {
    if (tokensAfter <= options.budget || options.signal?.aborted === true) {
      break;
    }
    const seq = message.origin.seq;
    const event = bySeq.get(seq);
    if (event?.type !== 'tool.result' || !closed.has(seq)) {
      continue;
    }
    // 已收据化的来源不重复转存；后到的旧摘要屏障会恢复原始正文，允许重新选择。
    if (
      !message.content.some(
        (block) => block.kind === 'tool_result' && block.output === event.output,
      )
    ) {
      continue;
    }
    const receipt = await receiptOf(seq, event, options.blobs);
    if (receipt === undefined) {
      unavailable.push(seq);
      continue;
    }
    const replacement = {
      ...message,
      content: message.content.map((block) =>
        block.kind === 'tool_result' ? { ...block, output: receipt.output } : block,
      ),
    };
    const saved = estimate([message]) - estimate([replacement]);
    if (saved < 128) {
      continue;
    }
    receipts.push(receipt);
    tokensAfter -= saved;
  }
  if (receipts.length === 0 || options.signal?.aborted === true) {
    return { committed: 0, tokensBefore, tokensAfter: tokensBefore, unavailable };
  }
  // append 在每次 CAS 重试时重验基准水位；竞争追加使草案失效，不会偷装到新尾部。
  const committed = await commitReceipts(options, history.throughSeq, receipts);
  // 结果事实本身无受众；持久收据跨运行重放，读取候选时仍按请求受众解释注入和摘要。
  tokensAfter = estimate(
    deriveMessages(
      options.log.sessionId,
      await options.log.records(),
      options.audience === undefined ? {} : { audience: options.audience },
    ).messages,
  );
  return {
    committed: committed ? receipts.length : 0,
    tokensBefore,
    tokensAfter,
    unavailable,
    ...(committed ? {} : { stale: true as const }),
  };
}
