import { spawn, type ChildProcess } from 'node:child_process';
import { stat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}
type Listener = (method: string, params: Record<string, unknown>, sessionId?: string) => void;
interface Frame {
  id?: number;
  result?: unknown;
  error?: unknown;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

export interface LaunchOptions {
  /** 无界面启动：只用于检测「这个程序能不能被私有管道驱动」，不给用户看窗口。 */
  readonly headless?: boolean;
}

/** 专用进程的私有 CDP 管道，不监听网络端口，不连接个人浏览器。 */
export async function launchChromium(
  executable: string,
  profile: string,
  options: LaunchOptions = {},
) {
  if (!path.isAbsolute(executable) || !(await stat(executable)).isFile()) {
    throw new Error('BROWSER_EXECUTABLE_INVALID');
  }
  await mkdir(profile, { recursive: true, mode: 0o700 });
  const child = spawn(
    executable,
    [
      ...(options.headless === true ? ['--headless=new'] : []),
      `--user-data-dir=${profile}`,
      '--remote-debugging-pipe',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], shell: false, windowsHide: true },
  );
  return new ChromiumPipe(child);
}
class ChromiumPipe {
  private serial = 0;
  private buffer = '';
  private closed = false;
  private listener: Listener | undefined;
  private readonly pending = new Map<number, Pending>();
  private readonly input: Writable;
  /** 进程真正退出（或根本没起来）时兑现；清理它写过的目录前要等这一刻。 */
  readonly exited: Promise<void>;
  constructor(private readonly child: ChildProcess) {
    this.exited = new Promise((resolve) => {
      child.once('exit', () => resolve());
      child.once('error', () => resolve());
    });
    this.input = child.stdio[3] as Writable;
    const output = child.stdio[4] as Readable;
    child.on('error', this.close);
    child.on('exit', this.close);
    this.input.on('error', this.close);
    output.on('error', this.close);
    output.setEncoding('utf8');
    output.on('data', (chunk: string) => this.receive(chunk));
  }
  get connected(): boolean {
    return !this.closed;
  }
  onEvent(listener: Listener) {
    this.listener = listener;
  }
  close = () => {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const request of this.pending.values()) {
      request.cleanup();
      request.reject(new Error('BROWSER_DISCONNECTED'));
    }
    this.pending.clear();
    this.child.kill();
  };
  command(
    method: string,
    params: Record<string, unknown> = {},
    signal?: AbortSignal,
    sessionId?: string,
  ): Promise<unknown> {
    signal?.throwIfAborted();
    if (this.closed) {
      return Promise.reject(new Error('BROWSER_DISCONNECTED'));
    }
    return new Promise((resolve, reject) => {
      const id = ++this.serial;
      const abort = () => {
        this.pending.delete(id);
        cleanup();
        reject(new Error('BROWSER_CANCELLED'));
      };
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        cleanup();
        reject(new Error('BROWSER_COMMAND_TIMEOUT'));
        this.close();
      }, 15_000);
      const cleanup = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
      };
      this.pending.set(id, { resolve, reject, cleanup });
      signal?.addEventListener('abort', abort, { once: true });
      this.input.write(
        `${JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) })}\0`,
      );
    });
  }
  private receive(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > 8_388_608) {
      this.close();
      return;
    }
    let split = this.buffer.indexOf('\0');
    while (split >= 0) {
      const raw = this.buffer.slice(0, split);
      this.buffer = this.buffer.slice(split + 1);
      try {
        this.dispatch(JSON.parse(raw) as Frame);
      } catch {
        this.close();
      }
      split = this.buffer.indexOf('\0');
    }
  }
  private dispatch(message: Frame): void {
    const request = message.id === undefined ? undefined : this.pending.get(message.id);
    if (request !== undefined) {
      request.cleanup();
      this.pending.delete(message.id!);
      if (message.error) {
        request.reject(new Error('BROWSER_COMMAND_FAILED'));
      } else {
        request.resolve(message.result);
      }
    } else if (message.method) {
      this.listener?.(message.method, message.params ?? {}, message.sessionId);
    }
  }
}
