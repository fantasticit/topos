import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { access, constants, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DuplexProcess, ProcessExit, ProcessLaunch } from '../process-supervisor.js';
import { PTY_BOOTSTRAP } from './pty-bootstrap.js';

export function assertPtySize(columns: number, rows: number): void {
  if (![columns, rows].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 1000)) {
    throw new Error('交互进程尺寸无效，请使用 1 至 1000 的整数后重试。');
  }
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined || process.platform === 'win32') {
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      throw error;
    }
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

class PtySession {
  private readonly child: ChildProcess;
  private ptyPid: number | undefined;
  private release: (() => void) | undefined;
  private closed = false;
  private stopped = false;
  private reported: ProcessExit | undefined;
  private cleanupError: unknown;
  private failureCode = 'PROCESS_EXITED';
  private readonly ready = deferred<void>();
  private readonly exit = deferred<ProcessExit>();
  private readonly pending = new Map<number, ReturnType<typeof deferred<void>>>();
  private sequence = 0;

  constructor(
    private readonly options: ProcessLaunch,
    bootstrap: string,
  ) {
    this.child = spawn(process.execPath, ['-e', bootstrap], {
      cwd: options.cwd,
      env: { ...options.env },
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    this.child.stdout!.on('data', options.stdout);
    this.child.stderr!.on('data', options.stderr);
    this.child.on('error', (error) => {
      this.reported = { code: null, error: error.message };
      this.ready.reject(error);
    });
    this.child.on('message', (raw) => this.onMessage(raw as Record<string, unknown>));
    this.child.on('close', (code, signal) => this.onClose(code, signal));
    void this.ready.promise.catch(() => undefined);
  }

  private terminate(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    // PTY 有自己的会话/进程组，不能仅回收监督器的组。
    try {
      killGroup(this.ptyPid);
    } catch (error) {
      this.cleanupError = error;
    }
    try {
      if (this.release !== undefined) {
        this.release();
      } else {
        killGroup(this.child.pid);
        this.child.kill('SIGKILL');
      }
    } catch (error) {
      this.cleanupError ??= error;
      this.child.kill('SIGKILL');
    }
  }

  private onClose(code: number | null, signal: NodeJS.Signals | null): void {
    this.closed = true;
    this.terminate();
    const error = Object.assign(new Error(this.reported?.error ?? '交互进程意外结束，请重试。'), {
      code: this.failureCode,
    });
    this.ready.reject(error);
    for (const waiter of this.pending.values()) {
      waiter.reject(error);
    }
    this.pending.clear();
    this.exit.resolve(
      this.reported ?? { code, ...(signal === null ? {} : { signal, error: error.message }) },
    );
  }

  private onMessage(message: Record<string, unknown>): void {
    if (message.type === 'ready' && typeof message.pid === 'number') {
      this.ptyPid = message.pid;
      this.ready.resolve();
    } else if (message.type === 'ack' && typeof message.id === 'number') {
      this.pending.get(message.id)?.resolve();
      this.pending.delete(message.id);
    } else if (message.type === 'exit' || message.type === 'failure') {
      if (message.type === 'failure' && typeof message.code === 'string') {
        this.failureCode = message.code;
      }
      this.reported = {
        code: typeof message.code === 'number' ? message.code : null,
        ...(typeof message.signal === 'string' ? { signal: message.signal } : {}),
        ...(typeof message.error === 'string' ? { error: message.error } : {}),
      };
      this.terminate();
    }
  }

  private send(message: Record<string, unknown>): Promise<void> {
    if (this.closed || this.stopped) {
      return Promise.reject(new Error('交互进程已关闭，请重新启动。'));
    }
    const id = ++this.sequence;
    const waiter = deferred<void>();
    this.pending.set(id, waiter);
    this.child.send({ ...message, id }, (error) => {
      if (error !== null) {
        this.pending.delete(id);
        waiter.reject(error);
      }
    });
    return waiter.promise;
  }

  private notify(message: Record<string, unknown>): void {
    void this.send(message).catch(() => this.terminate());
  }

  async start(): Promise<DuplexProcess> {
    const timer = setTimeout(() => {
      this.ready.reject(new Error('交互进程启动超时，请重试。'));
      this.terminate();
    }, 5000);
    try {
      await once(this.child, 'spawn');
      if (process.platform === 'win32') {
        const { attachWindowsJob } = await import('./windows-job.js');
        this.release = attachWindowsJob(this.child.pid!);
      }
      // resolve 不执行扩展代码；原生模块仅由 bootstrap 的 require 加载。
      const module = createRequire(import.meta.url).resolve('node-pty');
      this.child.send(
        {
          type: 'start',
          module,
          command: this.options.command,
          args: this.options.args,
          cwd: this.options.cwd,
          env: this.options.env,
          columns: this.options.pty!.columns,
          rows: this.options.pty!.rows,
        },
        (error) => {
          if (error !== null) {
            this.ready.reject(error);
          }
        },
      );
      await this.ready.promise;
      return this.handle();
    } catch (error) {
      this.terminate();
      await this.exit.promise;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private handle(): DuplexProcess {
    return {
      pid: this.ptyPid!,
      exited: this.exit.promise,
      write: (text) =>
        Buffer.byteLength(text) > 64 * 1024
          ? Promise.reject(new Error('单次输入超过 64 KiB。'))
          : this.send({ type: 'write', text }),
      resize: (columns, rows) => {
        assertPtySize(columns, rows);
        this.notify({ type: 'resize', columns, rows });
      },
      interrupt: () => this.notify({ type: 'interrupt' }),
      end: () => this.notify({ type: 'end' }),
      stop: async () => {
        this.terminate();
        await this.exit.promise;
        if (this.cleanupError !== undefined) {
          throw this.cleanupError;
        }
      },
    };
  }
}

/** 此入口只接受已授权参数；bootstrap 仅由内部实现与独立进程验收提供。 */
export async function launchPty(
  options: ProcessLaunch,
  bootstrap = PTY_BOOTSTRAP,
): Promise<DuplexProcess> {
  if (options.pty === undefined) {
    throw new Error('缺少交互进程尺寸。');
  }
  assertPtySize(options.pty.columns, options.pty.rows);
  try {
    if (!(await stat(options.cwd)).isDirectory()) {
      throw new Error();
    }
    await access(options.cwd, constants.R_OK | constants.X_OK);
  } catch {
    throw Object.assign(new Error('交互进程工作目录不可用。'), { code: 'PROCESS_CWD_UNAVAILABLE' });
  }
  return new PtySession(options, bootstrap).start();
}
