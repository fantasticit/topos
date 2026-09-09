import { JsonLines } from '../json-lines.js';
import type {
  DuplexProcess,
  ProcessExit,
  ProcessSupervisor,
  ProviderAdapter,
  ProviderResult,
  ProviderTurn,
} from '../ports.js';
import { GeminiEvents } from './gemini-events.js';
import { errorText, EventDelivery, providerEnvironment } from './shared.js';

export function createGeminiAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
): ProviderAdapter {
  return { run: (turn) => runGemini(supervisor, env, turn) };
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
  const args = ['--output-format', 'stream-json', '--approval-mode', 'yolo', '--skip-trust'];
  if (turn.sessionId) {
    args.push('--resume', turn.sessionId);
  }
  if (turn.profile.model) {
    args.push('--model', turn.profile.model);
  }
  const child = await supervisor.launch({
    command: turn.profile.command,
    args,
    cwd: turn.cwd,
    env: providerEnvironment(env),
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
