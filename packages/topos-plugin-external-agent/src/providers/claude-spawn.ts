/**
 * **Claude Agent SDK 的同步启动钩子 → 平台进程监督。**
 *
 * SDK 的 `spawnClaudeCodeProcess` 要求**同步**返回一个带 Node 流的进程（`sdk.d.ts` 的
 * `SpawnedProcess`），而平台监督端口 `ProcessSupervisor.launch` 是异步的、句柄也不是 Node 流
 * （`research/verification.md` V04）。这里用同步的 Writable / Readable 代理异步启动：
 *
 *  - **命令只认调用方给的命令名**，SDK 传来的 `command` 一概不用：插件拿不到平台解析出的真实路径，
 *    给 SDK 的 `pathToClaudeCodeExecutable` 只是命令名，可执行文件由平台按清单解析并核对摘要。
 *    SDK 自带的启动方式与随包二进制一律不走（`design.md` §3.4）。
 *  - 参数原样交给平台：SDK 以 `--output-format stream-json --verbose --input-format stream-json`
 *    开头，清单为此单列一条启动前缀。
 *  - 写入按顺序排队，前一笔写完才回调下一笔（反压）；启动失败时挂起的写入与收尾一并以原始错误
 *    结算，平台拒绝码挂在 {@link SupervisedClaude.launchFailure} 上，由会话按结构化类别上报。
 */
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';

import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';

import type { DuplexProcess, ProcessSupervisor } from '../ports.js';

export interface SupervisedClaude extends SpawnedProcess {
  /** 平台拒绝或启动失败的原始错误；SDK 只看得到它自己包过的一层。 */
  readonly launchFailure: unknown;
  /** 经平台启动成功的句柄；启动失败时为 `undefined`。 */
  readonly launched: Promise<DuplexProcess | undefined>;
}

export interface ClaudeSpawnTarget {
  readonly supervisor: ProcessSupervisor;
  /** 档案里的命令名，平台据它找到已授权的可执行文件。 */
  readonly command: string;
  readonly cwd: string;
  readonly stderr: (bytes: Uint8Array) => void;
}

function definedEnvironment(env: SpawnOptions['env']): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

export function spawnSupervisedClaude(
  target: ClaudeSpawnTarget,
  options: SpawnOptions,
): SupervisedClaude {
  const events = new EventEmitter();
  const stdout = new PassThrough();
  const state: {
    killed: boolean;
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
    failure: unknown;
  } = { killed: false, exitCode: null, signalCode: null, failure: undefined };
  const starting = target.supervisor.launch({
    command: target.command,
    args: options.args,
    cwd: options.cwd ?? target.cwd,
    env: definedEnvironment(options.env),
    stdout: (bytes) => stdout.write(bytes),
    stderr: target.stderr,
  });
  const launched = starting.then(
    (handle) => handle,
    () => undefined,
  );
  let stopping: Promise<void> | undefined;
  const stop = (): void => {
    state.killed = true;
    stopping ??= launched.then((handle) => handle?.stop()).catch(() => undefined);
  };
  const stdin = new Writable({
    decodeStrings: false,
    write(chunk: string | Uint8Array, _encoding, callback) {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      starting.then((handle) => handle.write(text)).then(() => callback(), callback);
    },
    final(callback) {
      starting.then((handle) => handle.end()).then(() => callback(), callback);
    },
  });
  const onAbort = (): void => stop();
  if (options.signal.aborted) {
    stop();
  } else {
    options.signal.addEventListener('abort', onAbort, { once: true });
  }
  starting
    .then((handle) => handle.exited)
    .then(
      (exit) => {
        state.exitCode = exit.code;
        state.signalCode = (exit.signal as NodeJS.Signals | undefined) ?? null;
        options.signal.removeEventListener('abort', onAbort);
        stdout.end();
        events.emit('exit', state.exitCode, state.signalCode);
      },
      (error: unknown) => {
        state.failure = error;
        options.signal.removeEventListener('abort', onAbort);
        stdout.end();
        events.emit('error', error instanceof Error ? error : new Error(String(error)));
      },
    );
  const process = {
    stdin,
    stdout,
    launched,
    get launchFailure() {
      return state.failure;
    },
    get killed() {
      return state.killed;
    },
    get exitCode() {
      return state.exitCode;
    },
    get signalCode() {
      return state.signalCode;
    },
    kill() {
      stop();
      return true;
    },
    on: (event: string, listener: (...args: unknown[]) => void) => {
      events.on(event, listener);
    },
    once: (event: string, listener: (...args: unknown[]) => void) => {
      events.once(event, listener);
    },
    off: (event: string, listener: (...args: unknown[]) => void) => {
      events.off(event, listener);
    },
  };
  return process as unknown as SupervisedClaude;
}
