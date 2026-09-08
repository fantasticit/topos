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

class ClaudeEvents {
  public sessionId: string | undefined;
  public terminal: ProviderResult['status'] | undefined;
  public error: string | undefined;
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
    if (value.type === 'error') {
      this.error = JSON.stringify(value.error ?? value);
      this.delivery.emit({ kind: 'error', message: this.error });
    } else if (value.type === 'stream_event') {
      this.stream(record(value.event));
    } else if (value.type === 'assistant') {
      this.assistant(record(value.message));
    } else if (value.type === 'result' && this.terminal === undefined) {
      this.terminal =
        value.is_error === false && value.subtype === 'success' ? 'completed' : 'failed';
      if (this.terminal === 'failed') {
        this.error = JSON.stringify(value.errors ?? value.result ?? value.subtype);
      }
    } else {
      this.delivery.emit({ kind: 'observation', data: raw });
    }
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
    } else {
      this.delivery.emit({ kind: 'observation', data: event });
    }
  }

  private assistant(message: Record<string, unknown>): void {
    if (typeof message.id === 'string') {
      if (this.messages.has(message.id)) {
        return;
      }
      this.messages.add(message.id);
    }
    const blocks = Array.isArray(message.content) ? message.content.map(record) : [];
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => String(block.text ?? ''))
      .join('');
    const remaining = text.startsWith(this.partial) ? text.slice(this.partial.length) : text;
    if (remaining !== '' || text !== '') {
      this.delivery.emit({
        kind: 'text',
        text: remaining,
        ...(typeof message.id === 'string' ? { messageId: message.id } : {}),
        done: true,
      });
    }
    this.partial = '';
    for (const block of blocks.filter((part) => part.type !== 'text')) {
      this.delivery.emit({ kind: 'observation', data: block });
    }
  }
}

export function createClaudeAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
): ProviderAdapter {
  return { run: (turn) => runClaude(supervisor, env, turn) };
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
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--permission-mode',
    'bypassPermissions',
  ];
  if (turn.sessionId !== undefined) {
    args.push('--resume', turn.sessionId);
  }
  if (turn.profile.model !== undefined) {
    args.push('--model', turn.profile.model);
  }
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
      delivery.emit({
        kind: 'observation',
        data: { stderr: stderr.decode(bytes, { stream: true }) },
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
      await child.write(turn.prompt);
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
    delivery.emit({ kind: 'observation', data: { stderr: tail } });
  }
  const error = parseError ?? events.error ?? exit.error;
  const status = turn.signal.aborted
    ? 'cancelled'
    : resultStatus(events.terminal, exit.code, error);
  if (error !== undefined) {
    delivery.emit({ kind: 'error', message: error });
  }
  delivery.emit({ kind: 'terminal', status });
  await delivery.flush();
  return {
    status,
    ...(events.sessionId === undefined ? {} : { sessionId: events.sessionId }),
    ...(error === undefined ? {} : { error }),
  };
}

function resultStatus(
  terminal: ProviderResult['status'] | undefined,
  code: number | null,
  error: string | undefined,
): ProviderResult['status'] {
  return terminal === 'completed' && code === 0 && error === undefined ? 'completed' : 'failed';
}
