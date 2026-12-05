/**
 * **应用代跑登录**（切片 B）：在用户点「登录」后，经平台授权的登录请求启动 `claude auth login` /
 * `codex login`，由程序自己拉起浏览器；本服务只看进程的去留。
 *
 * - 程序输出了登录地址（`https://`）才算「正在等待登录」；之前只是「启动中」，界面不说已打开浏览器。
 * - 退出码 0 即成功；其余退出是失败，带程序最后一行输出（脱敏、原样）。
 * - 5 分钟未退出即超时，取消与超时都调平台交回的 `stop()` 结束进程（宿主按进程组结束）。
 * - Codex 登录不带私有 `CODEX_HOME`，写进全局目录，并强制文件保存：私有目录靠符号链接接上它，
 *   终端也同时登录。
 */
import type { DuplexProcess, PluginProcessAccess } from '@topos/plugin-node-api';

import { redactDetail } from '../failure-cause.js';

/** 登录用的进程请求（联网、会拉起浏览器），与清单 `runtime.nativeCapabilities` 一致。 */
export const LOCAL_ENGINES_LOGIN_REQUEST = 'local-engines-login';
export const LOGIN_TIMEOUT_MS = 5 * 60_000;

export type LoginPhase =
  'idle' | 'starting' | 'waiting' | 'succeeded' | 'failed' | 'timed-out' | 'cancelled';

export interface LoginStatus {
  readonly phase: LoginPhase;
  /** 失败时程序自己的最后一行输出（已脱敏）。 */
  readonly detail?: string;
}

/** 两款程序的登录参数；与清单登录请求的 `fixedPrefixes` 逐字一致。 */
export const LOGIN_ARGS: Readonly<Record<'codex' | 'claude', readonly string[]>> = {
  codex: ['login', '-c', 'cli_auth_credentials_store=file'],
  claude: ['auth', 'login', '--claudeai'],
};

const LOGIN_ENVIRONMENT_KEYS = [
  'PATH',
  'HOME',
  'USER',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
] as const;

interface Session {
  status: LoginStatus;
  child?: DuplexProcess | undefined;
  ending?: 'cancelled' | 'timed-out';
  output: string;
}

export interface EngineLogins {
  start(executableId: 'codex' | 'claude'): Promise<LoginStatus>;
  status(executableId: 'codex' | 'claude'): LoginStatus;
  cancel(executableId: 'codex' | 'claude'): Promise<LoginStatus>;
  close(): Promise<void>;
}

const ACTIVE: readonly LoginPhase[] = ['starting', 'waiting'];

function lastLine(text: string): string {
  return (
    text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .at(-1) ?? ''
  );
}

export function createEngineLogins(options: {
  readonly processes: PluginProcessAccess;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
}): EngineLogins {
  const sessions = new Map<string, Session>();
  const decoder = new TextDecoder();
  const settle = (session: Session, code: number | null, error: string | undefined) => {
    if (session.ending !== undefined) {
      session.status = { phase: session.ending };
    } else if (code === 0 && error === undefined) {
      session.status = { phase: 'succeeded' };
    } else {
      const detail = redactDetail(lastLine(error ?? session.output));
      session.status = { phase: 'failed', ...(detail === '' ? {} : { detail }) };
    }
    session.child = undefined;
  };
  const end = async (session: Session, ending: 'cancelled' | 'timed-out') => {
    if (session.child === undefined || !ACTIVE.includes(session.status.phase)) {
      return;
    }
    session.ending = ending;
    await session.child.stop();
  };
  const launch = async (executableId: 'codex' | 'claude', session: Session) => {
    const take = (bytes: Uint8Array) => {
      session.output = `${session.output}${decoder.decode(bytes, { stream: true })}`.slice(-8192);
      if (session.status.phase === 'starting' && /https:\/\//u.test(session.output)) {
        session.status = { phase: 'waiting' };
      }
    };
    const child = await options.processes.launch({
      requestId: LOCAL_ENGINES_LOGIN_REQUEST,
      executableId,
      args: LOGIN_ARGS[executableId],
      inheritEnvKeys: LOGIN_ENVIRONMENT_KEYS.filter(
        (key) => options.environment[key] !== undefined,
      ),
      cwdKind: 'user-home',
      network: true,
      gui: true,
      signals: ['terminate'],
      readyDeadlineMs: options.timeoutMs ?? LOGIN_TIMEOUT_MS,
      health: 'process',
      restart: { maxAttempts: 0, windowMs: 60_000 },
      stdout: take,
      stderr: take,
    });
    session.child = child;
    const timer = setTimeout(
      () => void end(session, 'timed-out'),
      options.timeoutMs ?? LOGIN_TIMEOUT_MS,
    );
    void child.exited.then(
      (exit) => {
        clearTimeout(timer);
        settle(session, exit.code, exit.error);
      },
      (error: unknown) => {
        clearTimeout(timer);
        settle(session, null, error instanceof Error ? error.message : String(error));
      },
    );
  };
  return {
    async start(executableId) {
      const current = sessions.get(executableId);
      if (current !== undefined && ACTIVE.includes(current.status.phase)) {
        return current.status;
      }
      const session: Session = { status: { phase: 'starting' }, output: '' };
      sessions.set(executableId, session);
      try {
        await launch(executableId, session);
      } catch (error) {
        // 平台拒绝或启动失败：原样抛给界面，按授权或检查失败处理，不记成一次登录失败。
        sessions.delete(executableId);
        throw error;
      }
      return session.status;
    },
    status(executableId) {
      return sessions.get(executableId)?.status ?? { phase: 'idle' };
    },
    async cancel(executableId) {
      const session = sessions.get(executableId);
      if (session !== undefined) {
        await end(session, 'cancelled');
      }
      return session?.status ?? { phase: 'idle' };
    },
    async close() {
      await Promise.allSettled([...sessions.values()].map((session) => end(session, 'cancelled')));
    },
  };
}
