import { ClaudeUsageLedger, preferredUsage } from './claude-usage.js';
import { claudeUsage } from './usage.js';
import type { ProviderUsage } from '../ports.js';
import { JsonLines } from '../json-lines.js';
import type {
  DuplexProcess,
  ExternalAccess,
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
      this.delivery.emit({ kind: 'observation', data: raw });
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
      this.delivery.emit({ kind: 'observation', data: block });
    }
  }
}

/**
 * 档位 → `claude --permission-mode` 的那一档。
 *
 * 三个值在本机 `claude --help` 上逐字核对过（可选项是
 * acceptEdits / auto / bypassPermissions / manual / dontAsk / plan）。
 *
 * **不给档位即 `bypassPermissions`**：外部 Agent 那条路上用户刚刚亲手授权过这一次，
 * 而它此前就是这么跑的——这一行保证那条路一个字节都没变。
 */
/** 这一轮的完整命令行参数。抽成纯函数是行数逼出来的，但它本来就该有名字。 */
function claudeArgs(turn: ProviderTurn): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--permission-mode',
    turn.purpose ? 'dontAsk' : claudePermission(turn.access),
    /*
     * **「会弹窗的一律自动拒绝」。** `claude --help` 原话：`none` —— *nobody:
     * anything that would prompt is denied automatically; the permission mode
     * still decides everything else*。缺省是 `host`，而 `-p` 这条路上既没有
     * SDK host、也没给 `--permission-prompt-tool`：回落到 `host` 的结果要么挂着
     * 等一个不会来的答复、要么报错，**都不是"拒绝"**。
     *
     * 权限档只说"什么算越界"，这一格才兑现"越界之后怎么办"。**两格缺一不可**——
     * 把成员执行迁进本插件时这一格被无声丢掉过一次（`main` 的 `agent-delegate.ts`
     * 里它与 `--permission-mode` 成对出现），而当时那条名叫「只读的成员真的只读」
     * 的用例照样是绿的：它断的是 argv 里有没有 `dontAsk`，那是参数拼装层，
     * 而缺陷在进程实际权限层。
     */
    '--permission-prompts',
    'none',
    ...(turn.access?.extraDirs ?? []).flatMap((dir) => ['--add-dir', dir]),
  ];
  if (turn.sessionId !== undefined) {
    args.push('--resume', turn.sessionId);
  }
  if (turn.bridge?.claudeConfigPath) {
    args.push('--mcp-config', turn.bridge.claudeConfigPath);
  }
  if (turn.purpose) {
    args.push('--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}');
  }
  if (turn.profile.model !== undefined) {
    args.push('--model', turn.profile.model);
  }
  if (turn.profile.effort !== undefined) {
    args.push('--effort', turn.profile.effort);
  }
  return args;
}

function claudePermission(access: ExternalAccess | undefined): string {
  if (access === undefined || access.level === 'full') {
    return 'bypassPermissions';
  }
  return access.level === 'workspace-write' ? 'acceptEdits' : 'dontAsk';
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
    delivery.emit({ kind: 'observation', data: { stderr: tail } });
  }
  events.flushEstimate();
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
    ...(events.usage ? { usage: events.usage } : {}),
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
