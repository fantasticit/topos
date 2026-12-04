/**
 * Claude Code 的 stream-json 消息解析与回合收尾：`-p` 每轮进程与 SDK 持久会话共用这一份，
 * 两条路给出的事件逐字节相同（SDK 交出的消息就是程序 stdout 上的同一行 JSON）。
 */
import { signedOutCause } from './provider-error.js';
import type { FailureCause } from '../failure-cause.js';
import { ClaudeUsageLedger, preferredUsage } from './claude-usage.js';
import { claudeUsage } from './usage.js';
import type { ProviderResult, ProviderTurn, ProviderUsage } from '../ports.js';
import { EventDelivery, record } from './shared.js';
import { claudeBlockEvent, claudeUserEvents } from './engine-events.js';
import { bridgedClaudeTool, NO_BRIDGED_TOOLS, type BridgedTools } from './tool-bridge.js';

/** stream-json 行的解析；工具与公开思考在这里直接定形（`engine-events.ts`）。 */
export class ClaudeEvents {
  public sessionId: string | undefined;
  public terminal: ProviderResult['status'] | undefined;
  public error: string | undefined;
  /** 消息顶层 `error` 报出的类别（SDK `SDKAssistantMessageError`）；只认登录失效。 */
  public errorCause: FailureCause | undefined;
  private reportedUsage: ProviderUsage | undefined;
  private readonly usageLedger = new ClaudeUsageLedger();
  public get usage(): ProviderUsage | undefined {
    return preferredUsage(this.reportedUsage, this.usageLedger.total());
  }
  private estimate: Record<string, unknown> | undefined;
  private estimateCount = 0;
  private estimateDelta = 0;
  private partial = '';
  private messageId: string | undefined;
  private readonly messages = new Set<string>();
  /** 这一轮里已开始的桥接工具调用；停止后它们的失败结果按取消定形。 */
  private readonly bridgedCalls = new Set<string>();
  /** 这一轮里端口按取消结算的调用（`tool-bridge.ts` 的 `noteCancelled` 记入）；结果按取消定形。 */
  public readonly portCancelled = new Set<string>();
  private readonly stopped: AbortSignal | undefined;
  /**
   * `bridged` 是这一轮的桥接工具查找表（`tool-bridge.ts`）；这一轮没挂工具服务即缺省的空表。
   * `turn.signal` 是这一轮的停止信号；不给即从不按停止处理。
   */
  public constructor(
    turn: Pick<ProviderTurn, 'sessionId'> & { readonly signal?: AbortSignal },
    private readonly delivery: EventDelivery,
    private readonly bridged: BridgedTools = NO_BRIDGED_TOOLS,
  ) {
    this.sessionId = turn.sessionId;
    this.stopped = turn.signal;
  }

  public receive(raw: unknown): void {
    const value = record(raw);
    if (typeof value.session_id === 'string' && value.session_id !== this.sessionId) {
      if (this.sessionId !== undefined) {
        throw new Error('外部程序返回了不同的会话标识，已拒绝继续。');
      }
      this.sessionId = value.session_id;
      this.delivery.emit({ kind: 'session', sessionId: value.session_id });
    }
    this.usageLedger.observe(value);
    if (value.type === 'assistant') {
      this.errorCause ??= signedOutCause(value);
    }
    if (this.captureEstimate(value)) {
      return;
    }
    if (value.type === 'error') {
      this.error = JSON.stringify(value.error ?? value);
      this.delivery.emit({ kind: 'error', message: this.error });
    } else if (value.type === 'stream_event') {
      this.stream(record(value.event));
    } else if (value.type === 'assistant') {
      this.assistant(record(value.message));
    } else if (value.type === 'result' && this.terminal === undefined) {
      this.reportedUsage = claudeUsage(value.usage);
      this.terminal =
        value.is_error === false && value.subtype === 'success' ? 'completed' : 'failed';
      if (this.terminal === 'failed') {
        this.error = JSON.stringify(value.errors ?? value.result ?? value.subtype);
      }
    } else {
      const interrupted = (callId: string): boolean =>
        this.bridgedCalls.has(callId) &&
        (this.stopped?.aborted === true || this.portCancelled.has(callId));
      for (const event of claudeUserEvents(value, interrupted) ?? [
        { kind: 'observation' as const, data: raw },
      ]) {
        this.delivery.emit(event);
      }
    }
  }

  private captureEstimate(value: Record<string, unknown>): boolean {
    if (value.type === 'system' && value.subtype === 'thinking_tokens') {
      this.estimate = value;
      this.estimateCount += 1;
      this.estimateDelta += Number(value.estimated_tokens_delta) || 0;
      return true;
    }
    const event = record(value.event);
    if (!(
      value.type === 'stream_event' &&
      event.type === 'content_block_delta' &&
      record(event.delta).type === 'thinking_delta'
    )) {
      this.flushEstimate();
    }
    return false;
  }
  public flushEstimate(): void {
    if (!this.estimate) {
      return;
    }
    this.delivery.emit({
      kind: 'observation',
      data: {
        ...this.estimate,
        estimated_tokens_delta: this.estimateDelta,
        mergedEvents: this.estimateCount,
      },
    });
    this.estimate = undefined;
    this.estimateCount = 0;
    this.estimateDelta = 0;
  }

  private stream(event: Record<string, unknown>): void {
    if (event.type === 'message_start' && typeof record(event.message).id === 'string') {
      this.messageId = String(record(event.message).id);
    }
    const delta = record(event.delta);
    if (
      event.type === 'content_block_delta' &&
      delta.type === 'text_delta' &&
      typeof delta.text === 'string'
    ) {
      this.partial += delta.text;
      this.delivery.emit({
        kind: 'text',
        text: delta.text,
        ...(this.messageId ? { messageId: this.messageId } : {}),
      });
    } else if (
      event.type === 'content_block_delta' &&
      delta.type === 'thinking_delta' &&
      typeof delta.thinking === 'string'
    ) {
      this.delivery.emit({ kind: 'thinking', text: delta.thinking });
    } else {
      this.delivery.emit({ kind: 'observation', data: event });
    }
  }

  private assistant(message: Record<string, unknown>): void {
    const blocks = Array.isArray(message.content) ? message.content.map(record) : [];
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => String(block.text ?? ''))
      .join('');
    const remaining = text.startsWith(this.partial) ? text.slice(this.partial.length) : text;
    if (!this.messages.has(`${String(message.id)}:${text}`) && (remaining !== '' || text !== '')) {
      this.delivery.emit({
        kind: 'text',
        text: remaining,
        ...(typeof message.id === 'string' ? { messageId: message.id } : {}),
        done: true,
      });
    }
    this.messages.add(`${String(message.id)}:${text}`);
    this.partial = '';
    for (const block of blocks.filter((part) => part.type !== 'text')) {
      const key = typeof block.id === 'string' ? `tool:${block.id}` : undefined;
      if (key && this.messages.has(key)) {
        continue;
      }
      if (key) {
        this.messages.add(key);
      }
      if (typeof block.id === 'string' && bridgedClaudeTool(String(block.name)) !== undefined) {
        this.bridgedCalls.add(block.id);
      }
      this.delivery.emit(
        claudeBlockEvent(block, this.bridged) ?? { kind: 'observation', data: block },
      );
    }
  }
}

/** 错误与终态先进投递队列、全部落盘，再把结论交回任务执行。 */
export async function settleClaude(
  delivery: EventDelivery,
  events: ClaudeEvents,
  status: ProviderResult['status'],
  error: string | undefined,
): Promise<ProviderResult> {
  const cause = status === 'failed' ? events.errorCause : undefined;
  if (error !== undefined) {
    delivery.emit({ kind: 'error', message: error, ...(cause === undefined ? {} : { cause }) });
  }
  delivery.emit({ kind: 'terminal', status });
  await delivery.flush();
  return {
    status,
    ...(events.usage ? { usage: events.usage } : {}),
    ...(events.sessionId === undefined ? {} : { sessionId: events.sessionId }),
    ...(error === undefined ? {} : { error }),
    ...(cause === undefined ? {} : { cause }),
  };
}

/** 程序没给出成功终态时的兜底说明（既有文字，两条执行路径共用）。 */
export function claudeFallbackFailure(code: number | null): string {
  return `Claude Code 未返回成功结果（退出码 ${String(code)}），请检查程序版本与登录状态后重试。`;
}
