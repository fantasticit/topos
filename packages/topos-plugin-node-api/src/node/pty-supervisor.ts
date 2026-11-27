import { createRequire } from 'node:module';
import type { DuplexProcess, ProcessExit, ProcessLaunch } from '../process-supervisor.js';

export interface NativePty {
  readonly pid: number;
  write(data: string): void;
  resize(columns: number, rows: number): void;
  kill(signal?: string): void;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (exit: { exitCode: number; signal?: number }) => void): { dispose(): void };
}
export type PtySpawner = (
  command: string,
  args: string[],
  options: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> },
) => NativePty;

function nativeSpawner(): PtySpawner {
  // 延迟加载：缺少目标平台原生模块只影响显式请求此能力的启动。
  const binding = createRequire(import.meta.url)('node-pty') as { spawn: PtySpawner };
  return binding.spawn;
}

function stopPty(child: NativePty): void {
  if (process.platform === 'win32') {
    child.kill();
    return;
  }
  // 本机伪终端创建独立进程组；先收回组，再处理已退出的组长。
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      throw error;
    }
  }
  try {
    child.kill('SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      throw error;
    }
  }
}

export function assertPtySize(columns: number, rows: number): void {
  if (![columns, rows].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 1000)) {
    throw new Error('交互进程尺寸无效，请使用 1 至 1000 的整数后重试。');
  }
}

/** 此入口只接受已通过声明、发行上限与用户授权交集的启动参数。 */
export async function launchPty(
  options: ProcessLaunch,
  spawn: PtySpawner = nativeSpawner(),
): Promise<DuplexProcess> {
  const size = options.pty;
  if (size === undefined) {
    throw new Error('缺少交互进程尺寸。');
  }
  assertPtySize(size.columns, size.rows);
  const child = spawn(options.command, [...options.args], {
    name: 'xterm-256color',
    cols: size.columns,
    rows: size.rows,
    cwd: options.cwd,
    env: { ...options.env, TERM: 'xterm-256color' },
  });
  let closed = false;
  let stopping: Promise<void> | undefined;
  let settle!: (exit: ProcessExit) => void;
  const exited = new Promise<ProcessExit>((resolve) => {
    settle = resolve;
  });
  const data = child.onData((text) => {
    if (!closed) {
      options.stdout(Buffer.from(text, 'utf8'));
    }
  });
  const exit = child.onExit((result) => {
    closed = true;
    data.dispose();
    settle({ code: result.exitCode, ...(result.signal ? { signal: String(result.signal) } : {}) });
  });
  const assertOpen = () => {
    if (closed || stopping !== undefined) {
      throw new Error('交互进程已关闭，请重新启动。');
    }
  };
  return {
    exited,
    async write(text) {
      assertOpen();
      if (Buffer.byteLength(text) > 64 * 1024) {
        throw new Error('单次输入超过 64 KiB。');
      }
      child.write(text);
    },
    resize(columns, rows) {
      assertOpen();
      assertPtySize(columns, rows);
      child.resize(columns, rows);
    },
    interrupt() {
      assertOpen();
      child.write('\u0003');
    },
    end() {
      if (!closed) {
        child.write('\u0004');
      }
    },
    stop() {
      stopping ??= (async () => {
        if (!closed) {
          stopPty(child);
        }
        await exited;
        exit.dispose();
      })();
      return stopping;
    },
  };
}
