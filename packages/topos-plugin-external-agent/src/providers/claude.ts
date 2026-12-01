import { claudeArgs } from './arguments.js';
import { failureDetail } from './provider-error.js';
import { JsonLines } from '../json-lines.js';
import type {
  DuplexProcess,
  ProcessExit,
  ProcessSupervisor,
  ProviderAdapter,
  ProviderResult,
  ProviderTurn,
} from '../ports.js';
import { errorText, EventDelivery, providerEnvironment } from './shared.js';
import { claudeFallbackFailure, ClaudeEvents, settleClaude } from './claude-events.js';
import { ClaudeSessions, type ClaudeSessionsOptions } from './claude-session.js';
import { isEngineProfile } from '../engine/engines.js';

export { ClaudeEvents } from './claude-events.js';

/**
 * 引擎会话（模型优先、整会话由本机程序持有）走每会话一个持久 SDK Query（`claude-session.ts`）；
 * 摘要轮次、召唤与成员任务仍是每轮一个 `claude -p` 进程。是否持有会话只在这一处判定，任务执行据此
 * 给轮次带上会话键、不开每轮消息桥（`provider-execution.ts`）。
 */
export function createClaudeAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  options: Omit<ClaudeSessionsOptions, 'supervisor' | 'env'> = {},
): ProviderAdapter {
  const sessions = new ClaudeSessions({ ...options, supervisor, env });
  return {
    preparesSession: true,
    summaryIsolation: 'no-tools',
    persistentSession: (profile) => isEngineProfile(profile),
    run: (turn) =>
      turn.sessionKey !== undefined && turn.purpose === undefined
        ? sessions.run(turn)
        : runClaude(supervisor, env, turn),
    dispose: () => sessions.dispose(),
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
    error = failureDetail(error, diagnostics, claudeFallbackFailure(exit.code));
  }
  return settleClaude(delivery, events, status, error);
}

function resultStatus(
  terminal: ProviderResult['status'] | undefined,
  code: number | null,
  error: string | undefined,
): ProviderResult['status'] {
  return terminal === 'completed' && code === 0 && error === undefined ? 'completed' : 'failed';
}
