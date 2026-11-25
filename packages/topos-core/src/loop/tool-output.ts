/** 工具输出只在分发层呈现一次；策略只提供额度和恢复说明，不接管原始结果。 */
import { defineWaterfall, type EventBus } from '../registry/events.js';
import { truncatedHeadOf } from '../store/spill.js';
import type { BlobStore } from '../store/types.js';
import type { ToolOutputBudget, ToolResult } from '../tools/types.js';
import type { ToolCallOutcome } from './types.js';
import { estimateTokens } from './history.js';

export interface ToolOutputPolicy {
  readonly historicalReceipts?: boolean | undefined;
  readonly blobs?: BlobStore | undefined;
  readonly limit?: number | undefined;
  readonly note?: ((saved: Pick<ToolResult, 'locator' | 'bytes'>) => string) | undefined;
}

/** 运行级策略贡献；不能在这里截断或保存正文。 */
export const TOOLS_OUTPUT_POLICY = defineWaterfall<
  { readonly runId: string },
  Promise<ToolOutputPolicy>
>('capability', 'tools.output-policy');

export async function outputPolicyOf(
  bus: EventBus | undefined,
  runId: string,
): Promise<ToolOutputPolicy> {
  return bus === undefined ? {} : bus.run(TOOLS_OUTPUT_POLICY, { runId }, async () => ({}));
}

export function outputBudgetOf(
  callId: string,
  batchSize: number,
  window: number | undefined,
  policy: ToolOutputPolicy,
): ToolOutputBudget | undefined {
  const validWindow = window !== undefined && Number.isSafeInteger(window) && window > 0;
  const coreLimit = validWindow
    ? Math.max(128, Math.min(24_000, Math.floor(window / Math.max(8, 3 * batchSize))))
    : undefined;
  const limit = Math.min(coreLimit ?? Infinity, policy.limit ?? Infinity);
  if (!Number.isFinite(limit)) {
    return undefined;
  }
  // 与 tool.result 的文本投影一致；false 比 true 长，另预留数组分隔符。
  const envelope = JSON.stringify({
    role: 'tool',
    content: [{ kind: 'tool_result', callId, output: '', isError: false }],
  }).length;
  return { maxCodeUnits: Math.max(0, limit - envelope) };
}

/** 额度数的是序列化后的 UTF-16 码元，包含正文内的转义和双引号，不冒充 token。 */
export function fitsToolOutput(output: string, budget: ToolOutputBudget | undefined): boolean {
  return budget === undefined || JSON.stringify(output).length <= budget.maxCodeUnits;
}

function defaultNote(saved: Pick<ToolResult, 'locator' | 'bytes'>): string {
  return saved.locator === undefined
    ? '[输出已缩短，完整内容未能保存，无法恢复。]'
    : `[中间输出已缩短，完整输出引用：${saved.locator}]`;
}

async function originalOf(
  result: ToolResult,
  blobs: BlobStore | undefined,
): Promise<Pick<ToolResult, 'locator' | 'bytes'>> {
  if (result.locator !== undefined) {
    return { locator: result.locator, bytes: result.bytes };
  }
  // 已截断且没有原件的正文不能再保存为“完整输出”。
  if (result.truncated === true || blobs === undefined) {
    return {};
  }
  try {
    return await blobs.put(new TextEncoder().encode(result.output));
  } catch {
    return {};
  }
}

function previewOf(text: string, length: number, note: string): string {
  const headLength = Math.ceil(length * 0.7);
  const tailLength = length - headLength;
  const head = truncatedHeadOf(text, headLength);
  const tail = tailLength === 0 ? '' : text.slice(-tailLength).replace(/^[\uDC00-\uDFFF]/u, '');
  return `${head}\n${note}${tail === '' ? '' : `\n${tail}`}`;
}

function boundedPreview(text: string, note: string, budget: ToolOutputBudget): string | undefined {
  if (!fitsToolOutput(note, budget)) {
    return undefined;
  }
  let low = 0;
  let high = Math.min(text.length, budget.maxCodeUnits);
  let output = note;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = previewOf(text, middle, note);
    if (fitsToolOutput(candidate, budget)) {
      output = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return output;
}

export async function presentToolOutcome(
  outcome: ToolCallOutcome,
  blobs: BlobStore | undefined,
  budget: ToolOutputBudget | undefined,
  policy: ToolOutputPolicy,
): Promise<ToolCallOutcome> {
  const result = outcome.result;
  if (budget === undefined || fitsToolOutput(result.output, budget)) {
    return outcome;
  }
  const saved = await originalOf(result, policy.blobs ?? blobs);
  const note = (policy.note ?? defaultNote)(saved);
  const output = boundedPreview(result.output, note, budget);
  return {
    ...outcome,
    ...(output === undefined ? { outputBudgetExceeded: true } : {}),
    result: {
      ...result,
      locator: saved.locator,
      bytes: saved.bytes,
      // 无法入窗时仍把完整恢复说明写入日志；循环据标记停止，不发送该请求。
      output: output ?? note,
      truncated: true,
    },
  };
}

/** 文本结果的实际序列化成本；媒体仍由请求装配及适配器单独计量。 */
export function toolOutputUsage(outcomes: readonly ToolCallOutcome[]) {
  const messages = outcomes.map(({ callId, result }) => ({
    role: 'tool',
    content: [{ kind: 'tool_result', callId, output: result.output, isError: !result.ok }],
  }));
  const serialized = JSON.stringify(messages);
  return {
    batchSize: outcomes.length,
    textCodeUnits: serialized.length,
    textUtf8Bytes: Buffer.byteLength(serialized, 'utf8'),
    estimatedTextTokens: estimateTokens(messages),
  };
}
