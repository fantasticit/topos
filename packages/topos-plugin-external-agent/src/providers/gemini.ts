import { JsonLines } from '../json-lines.js';
import { randomUUID } from 'node:crypto';
import type {
  DuplexProcess,
  ExternalAccess,
  ProcessExit,
  ProcessSupervisor,
  ProviderAdapter,
  ProviderResult,
  ProviderTurn,
} from '../ports.js';
import { GeminiEvents } from './gemini-events.js';
import { errorText, EventDelivery, providerEnvironment } from './shared.js';

/**
 * 档位 → `gemini --approval-mode` 的那一档。
 *
 * 四个值在本机 `gemini --help` 上逐字核对过：`default`（提示审批）、`auto_edit`
 * （自动批准编辑类工具）、`yolo`（自动批准全部）、`plan`（read-only mode）。
 * 只读那一档取 `plan` 而不是 `default`——`default` 的意思是"每件事都问人"，而这条路上
 * 没有人在场（派活的是团长），问了也没人答，运行会挂在那儿。
 *
 * **不给档位即 `yolo`**：外部 Agent 那条路上用户刚刚亲手授权过这一次，它此前就是这么
 * 跑的——这一行保证那条路一个字节都没变。
 */
function geminiApproval(access: ExternalAccess | undefined): string {
  if (access === undefined || access.level === 'full') {
    return 'yolo';
  }
  return access.level === 'workspace-write' ? 'auto_edit' : 'plan';
}

export function createGeminiAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
): ProviderAdapter {
  return {
    preparesSession: true,
    summaryIsolation: 'read-only',
    run: (turn) => runGemini(supervisor, env, turn),
  };
}
async function runGemini(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  turn: ProviderTurn,
): Promise<ProviderResult> {
  if (turn.signal.aborted) {
    return { status: 'cancelled' };
  }
  const delivery = new EventDelivery(turn);
  const events = new GeminiEvents(turn, delivery);
  const parser = new JsonLines((raw) => events.receive(raw));
  const decoder = new TextDecoder();
  let parseError: string | undefined;
  let diagnostics = '';
  const running: { child?: DuplexProcess } = {};
  const args = geminiArgs(turn);
  const child = await supervisor.launch({
    command: turn.profile.command,
    args,
    cwd: turn.cwd,
    env: {
      ...providerEnvironment(env),
      ...(turn.bridge?.geminiSettingsPath
        ? { GEMINI_CLI_SYSTEM_DEFAULTS_PATH: turn.bridge.geminiSettingsPath }
        : {}),
    },
    stdout(bytes) {
      if (parseError) {
        return;
      }
      try {
        parser.push(bytes);
      } catch (error) {
        parseError = errorText(error);
        void running.child?.stop();
      }
    },
    stderr(bytes) {
      const text = decoder.decode(bytes, { stream: true });
      diagnostics = (diagnostics + text).slice(-8192);
      delivery.emit({ kind: 'observation', data: { stderr: text } });
    },
  });
  running.child = child;
  const cancel = () => {
    void child.stop();
  };
  turn.signal.addEventListener('abort', cancel, { once: true });
  let exit: ProcessExit = { code: null };
  try {
    if (turn.signal.aborted || parseError) {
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
    parseError ??= errorText(error);
  }
  const tail = decoder.decode();
  if (tail) {
    diagnostics += tail;
    delivery.emit({ kind: 'observation', data: { stderr: tail } });
  }
  events.endMessage();
  const result = geminiResult(events, exit, parseError, diagnostics, turn.signal.aborted);
  const { status, error } = result;
  if (error) {
    delivery.emit({ kind: 'error', message: error });
  }
  delivery.emit({ kind: 'terminal', status });
  await delivery.flush();
  return result;
}
function geminiResult(
  events: GeminiEvents,
  exit: ProcessExit,
  parseError: string | undefined,
  diagnostics: string,
  cancelled: boolean,
): ProviderResult {
  let error = parseError ?? events.error ?? exit.error;
  let status: ProviderResult['status'] = 'failed';
  if (cancelled) {
    status = 'cancelled';
  } else if (
    events.initialized &&
    events.terminal === 'completed' &&
    exit.code === 0 &&
    error === undefined
  ) {
    status = 'completed';
  }
  if (status === 'failed') {
    error ??= diagnostics.trim() || `Gemini 未返回成功终态（退出码 ${String(exit.code)}）。`;
  }
  return {
    status,
    ...(events.sessionId ? { sessionId: events.sessionId } : {}),
    ...(events.usage ? { usage: events.usage } : {}),
    ...(error ? { error } : {}),
  };
}

function geminiArgs(turn: ProviderTurn): string[] {
  const args = [
    '--output-format',
    'stream-json',
    '--approval-mode',
    turn.purpose ? 'plan' : geminiApproval(turn.access),
    '--skip-trust',
    ...(turn.access?.extraDirs ?? []).flatMap((dir) => ['--include-directories', dir]),
  ];
  if (turn.sessionId) {
    args.push('--resume', turn.sessionId);
  }
  if (turn.profile.model) {
    args.push('--model', turn.profile.model);
  }
  if (turn.purpose) {
    args.push('--allowed-mcp-server-names', `__topos_summary_${randomUUID()}`);
  }
  return args;
}
