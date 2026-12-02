import type { ProviderEvent, ProviderTurn } from '../ports.js';
import { OutputThrottle } from './output-stream.js';

export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 在持久化前合并同一流的相邻分片，保持工具边界与完整内容。
 *
 * 工具输出增量另走 {@link OutputThrottle}：按调用攒成窗口帧再排队。同一调用的开始 / 结束、
 * 以及错误与终态到达前，先把缓冲中的输出交出，顺序与字节都不变。
 */
export class EventDelivery {
  private readonly queue: ProviderEvent[] = [];
  private cursor = 0;
  private pending: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failure: unknown;
  private readonly output = new OutputThrottle((event) => this.enqueue(event));
  public constructor(private readonly turn: ProviderTurn) {}
  public emit(event: ProviderEvent): void {
    if (event.kind === 'tool' && event.phase === 'progress') {
      this.output.push(event.callId, event.text);
      return;
    }
    if (event.kind === 'tool') {
      this.output.flush(event.callId);
    } else if (event.kind === 'error' || event.kind === 'terminal') {
      this.output.flush();
    }
    this.enqueue(event);
  }
  private enqueue(event: ProviderEvent): void {
    const previous = this.cursor < this.queue.length ? this.queue.at(-1) : undefined;
    const merged = mergeProviderDelta(previous, event);
    if (merged) {
      this.queue[this.queue.length - 1] = merged;
    } else {
      this.queue.push(event);
    }
    if (!this.pending && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.start();
      }, 20);
    }
  }
  private start(): void {
    this.pending ??= this.drain().finally(() => {
      this.pending = undefined;
      if (this.queue.length) {
        this.start();
      }
    });
  }
  private async drain(): Promise<void> {
    while (this.cursor < this.queue.length) {
      const event = this.queue[this.cursor++]!;
      try {
        await this.turn.emit(event);
      } catch (error) {
        this.failure ??= error;
      }
    }
    this.queue.length = 0;
    this.cursor = 0;
  }
  public async flush(): Promise<void> {
    this.output.flush();
    clearTimeout(this.timer);
    this.timer = undefined;
    do {
      this.start();
      await this.pending;
    } while (this.queue.length);
    if (this.failure !== undefined) {
      throw this.failure;
    }
  }
}

const MERGE_LIMIT = 32768;

/** 正文、公开思考与同一调用的输出：相邻且未封口才合并。 */
function mergeStructuredDelta(
  previous: ProviderEvent | undefined,
  next: ProviderEvent,
): ProviderEvent | undefined {
  if (
    previous?.kind === 'text' &&
    next.kind === 'text' &&
    !previous.done &&
    !next.done &&
    previous.messageId === next.messageId &&
    previous.text.length + next.text.length <= MERGE_LIMIT
  ) {
    return { ...previous, text: previous.text + next.text };
  }
  if (
    previous?.kind === 'thinking' &&
    next.kind === 'thinking' &&
    previous.text.length + next.text.length <= MERGE_LIMIT
  ) {
    return { ...previous, text: previous.text + next.text };
  }
  if (
    previous?.kind === 'tool' &&
    previous.phase === 'progress' &&
    next.kind === 'tool' &&
    next.phase === 'progress' &&
    previous.callId === next.callId &&
    previous.text.length + next.text.length <= MERGE_LIMIT
  ) {
    return { ...previous, text: previous.text + next.text };
  }
  return undefined;
}

function mergeProviderDelta(
  previous: ProviderEvent | undefined,
  next: ProviderEvent,
): ProviderEvent | undefined {
  const structured = mergeStructuredDelta(previous, next);
  if (structured !== undefined) {
    return structured;
  }
  if (previous?.kind !== 'observation' || next.kind !== 'observation') {
    return undefined;
  }
  const left = record(previous.data);
  const right = record(next.data);
  const a = record(left.delta);
  const b = record(right.delta);
  const fields: Record<string, string> = {
    input_json_delta: 'partial_json',
    thinking_delta: 'thinking',
    signature_delta: 'signature',
  };
  const field = fields[String(a.type)];
  if (
    field &&
    left.type === 'content_block_delta' &&
    right.type === left.type &&
    left.index === right.index &&
    b.type === a.type &&
    typeof a[field] === 'string' &&
    typeof b[field] === 'string' &&
    (a[field] as string).length + (b[field] as string).length <= 32768
  ) {
    return {
      kind: 'observation',
      data: { ...left, delta: { ...a, [field]: (a[field] as string) + (b[field] as string) } },
    };
  }
  return undefined;
}

export function providerEnvironment(
  env: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const result = { ...env };
  // 复用 CLI 自身配置，不继承调用者的 Git 仓库绑定、嵌套标记或 Topos 凭证。
  for (const key of Object.keys(result)) {
    if (
      /^(GIT_|TOPOS_|OPENAI_API_KEY$|ANTHROPIC_API_KEY$|ANTHROPIC_AUTH_TOKEN$|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$)/iu.test(
        key,
      )
    ) {
      delete result[key];
    }
  }
  return result;
}
