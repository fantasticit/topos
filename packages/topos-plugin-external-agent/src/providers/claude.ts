import { claudeArgs } from './arguments.js';
import { failureDetail, signedOutCause } from './provider-error.js';
import type { FailureCause } from '../failure-cause.js';
import { ClaudeUsageLedger, preferredUsage } from './claude-usage.js';
import { claudeUsage } from './usage.js';
import type { ProviderUsage } from '../ports.js';
import { JsonLines } from '../json-lines.js';
import type {
  DuplexProcess,
  ProcessExit,
  ProcessSupervisor,
  ProviderAdapter,
  ProviderResult,
  ProviderTurn,
} from '../ports.js';
import { errorText, EventDelivery, providerEnvironment, record } from './shared.js';
import { claudeBlockEvent, claudeUserEvents } from './engine-events.js';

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
  public constructor(
    turn: ProviderTurn,
    private readonly delivery: EventDelivery,
  ) {
    this.sessionId = turn.sessionId;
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
      for (const event of claudeUserEvents(value) ?? [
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
      this.delivery.emit(claudeBlockEvent(block) ?? { kind: 'observation', data: block });
    }
  }
}

export function createClaudeAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
): ProviderAdapter {
  return {
    preparesSession: true,
    summaryIsolation: 'no-tools',
    run: (turn) => runClaude(supervisor, env, turn),
  };
}

async function runClaude(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  turn: ProviderTurn,
): Promise<ProviderResult> {
  if (turn.signal.aborted) {
    return { status: 'cancelled' };
  }
  const delivery = new EventDelivery(turn);
  const events = new ClaudeEvents(turn, delivery);
  const parser = new JsonLines((raw) => events.receive(raw));
  let parseError: string | undefined;
  const running: { child?: DuplexProcess } = {};
  const stderr = new TextDecoder();
  let diagnostics = '';
  const args = claudeArgs(turn);
  const child = await supervisor.launch({
    command: turn.profile.command,
    args,
    cwd: turn.cwd,
    env: providerEnvironment(env),
    stdout(bytes) {
      try {
        parser.push(bytes);
      } catch (error) {
        parseError = errorText(error);
        void running.child?.stop();
      }
    },
    stderr(bytes) {
      const text = stderr.decode(bytes, { stream: true });
      diagnostics = `${diagnostics}${text}`.slice(-8192);
      delivery.emit({
        kind: 'observation',
        data: { stderr: text },
      });
    },
  });
  running.child = child;
  if (parseError !== undefined) {
    await child.stop();
  }
  const cancel = () => {
    void child.stop();
  };
  turn.signal.addEventListener('abort', cancel, { once: true });
  let exit: ProcessExit = { code: null };
  try {
    if (turn.signal.aborted) {
      await child.stop();
    } else {
      const prompt = turn.preparePrompt
        ? await turn.preparePrompt({ continuity: turn.sessionId ? 'unknown' : 'fresh' })
        : turn.prompt;
      await child.write(prompt);
      child.end();
    }
    exit = await child.exited;
  } catch (error) {
    parseError ??= errorText(error);
  } finally {
    turn.signal.removeEventListener('abort', cancel);
    await child.stop();
  }
  try {
    parser.end();
  } catch (error) {
    parseError = errorText(error);
  }
  const tail = stderr.decode();
  if (tail !== '') {
    diagnostics = `${diagnostics}${tail}`.slice(-8192);
    delivery.emit({ kind: 'observation', data: { stderr: tail } });
  }
  events.flushEstimate();
  let error = parseError ?? events.error ?? exit.error;
  const status = turn.signal.aborted
    ? 'cancelled'
    : resultStatus(events.terminal, exit.code, error);
  if (status === 'failed') {
    error = failureDetail(
      error,
      diagnostics,
      `Claude Code 未返回成功结果（退出码 ${String(exit.code)}），请检查程序版本与登录状态后重试。`,
    );
  }
  return settleClaude(delivery, events, status, error);
}

async function settleClaude(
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

function resultStatus(
  terminal: ProviderResult['status'] | undefined,
  code: number | null,
  error: string | undefined,
): ProviderResult['status'] {
  return terminal === 'completed' && code === 0 && error === undefined ? 'completed' : 'failed';
}
