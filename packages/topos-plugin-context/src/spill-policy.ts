/** 输出策略只贡献额度与回读说明；分发层统一保存原件并呈现，避免两次转存。 */
import { StoreError, type BlobStore, type Disposer, type EventBus } from '@topos/core';
import { TOOLS_OUTPUT_POLICY, type ToolOutputPolicy } from '@topos/core/extension';

import { BLOB_READ_TOOL_NAME } from './blob-read.js';

/** 单条结果的 UTF-16 基线额度，不作为 token 计数。 */
export const DEFAULT_TOOL_OUTPUT_LIMIT = 30_000;

export interface SpillPolicyOptions {
  readonly historicalReceipts?: boolean | undefined;
  readonly bus: EventBus;
  /** 贡献原件保存端口，不独立执行正文转存。 */
  readonly blobs: BlobStore;
  readonly runId?: string | undefined;
  readonly limit?: number | undefined;
}

export const SPILL_FAILED_NOTE = '[输出已截断：完整内容未能保存，无法回读]';

export function spillNoteOf(bytes: number | undefined, locator: string): string {
  const size = bytes === undefined ? '' : `完整内容共 ${bytes} 字节。`;
  return `[输出已截断：${size}用 ${BLOB_READ_TOOL_NAME} 传 locator=${locator} 分段回读]`;
}

export function attachSpillPolicy(options: SpillPolicyOptions): Disposer {
  const limit = options.limit ?? DEFAULT_TOOL_OUTPUT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new StoreError('INVALID_ARGUMENT', `截断阈值必须是正整数，收到 ${String(limit)}`);
  }
  return options.bus.use(TOOLS_OUTPUT_POLICY, async (payload, next): Promise<ToolOutputPolicy> => {
    const previous = await next();
    if (options.runId !== undefined && options.runId !== payload.runId) {
      return previous;
    }
    return {
      ...previous,
      blobs: options.blobs,
      historicalReceipts:
        options.historicalReceipts === true || previous.historicalReceipts === true,
      limit: Math.min(previous.limit ?? Infinity, limit),
      note: ({ locator, bytes }) =>
        locator === undefined ? SPILL_FAILED_NOTE : spillNoteOf(bytes, locator),
    };
  });
}
