import { launchPty } from './pty-supervisor.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import type { Writable } from 'node:stream';
import type {
  DuplexProcess,
  ProcessExit,
  ProcessLaunch,
  ProcessSupervisor,
} from '../process-supervisor.js';
import { PROCESS_BOOTSTRAP } from './bootstrap.js';
import { createRequire } from 'node:module';
import { validateBatchArguments } from './batch-arguments.js';

export interface NodeProcessSupervisorOptions {
  readonly resolveProgram: (
    command: string,
    env: Readonly<Record<string, string>>,
  ) => Promise<string>;
}

export function createNodeProcessSupervisor(
  config: NodeProcessSupervisorOptions,
): ProcessSupervisor {
  const active = new Set<DuplexProcess>();
  let disposed = false;
  return {
    async launch(options) {
      if (disposed) {
        throw new Error('外部进程监督器已关闭。');
      }
      const command = await config.resolveProgram(options.command, options.env);
      validateBatchArguments(command, options.args);
      const child =
        options.pty === undefined
          ? await launchManaged({ ...options, command })
          : await launchPty({ ...options, command });
      active.add(child);
      void child.exited.finally(() => active.delete(child));
      if (disposed) {
        await child.stop();
      }
      return child;
    },
    async dispose() {
      disposed = true;
      await Promise.all([...active].map((child) => child.stop()));
    },
  };
}

async function launchManaged(options: ProcessLaunch): Promise<DuplexProcess> {
  const command = options.command;
  const env = programEnvironment(options.env);
  const spawnModule = createRequire(import.meta.url).resolve('cross-spawn');
  const child = spawn(process.execPath, ['-e', PROCESS_BOOTSTRAP], {
    cwd: options.cwd,
    env: { ...env },
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  });
  let release: (() => void) | undefined;
  let reported: ProcessExit | undefined;
  let stopped = false;
  const terminate = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    if (release !== undefined) {
      release();
    } else if (child.pid !== undefined) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  };
  const exited = new Promise<ProcessExit>((resolve) => {
    child.on('error', (error) => {
      reported = { code: null, error: error.message };
    });
    child.on('close', (code, signal) => {
      terminate();
      resolve(reported ?? { code, ...(signal === null ? {} : { signal }) });
    });
  });
  child.stdout?.on('data', options.stdout);
  child.stderr?.on('data', options.stderr);
  child.stdin?.on('error', (error) => {
    if (!stopped) {
      reported = { code: null, error: error.message };
      terminate();
    }
  });
  child.on('message', (raw) => {
    const exit = processExitOf(raw);
    if (exit !== undefined) {
      reported = exit;
      terminate();
    }
  });
  try {
    await once(child, 'spawn');
    if (process.platform === 'win32') {
      const { attachWindowsJob } = await import('./windows-job.js');
      release = attachWindowsJob(child.pid!);
    }
    await new Promise<void>((resolve, reject) => {
      child.send(
        {
          type: 'start',
          command,
          spawnModule,
          args: options.args,
          cwd: options.cwd,
          env,
        },
        (error) => {
          if (error === null) {
            resolve();
          } else {
            reject(error);
          }
        },
      );
    });
  } catch (error) {
    terminate();
    await exited;
    throw error;
  }
  return {
    ...(child.pid === undefined ? {} : { pid: child.pid }),
    exited,
    write: (data) => writeInput(child.stdin, data),
    end() {
      child.stdin?.end();
    },
    async stop() {
      terminate();
      await exited;
    },
  };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function processExitOf(raw: unknown): ProcessExit | undefined {
  const message = record(raw);
  return message.type === 'exit'
    ? {
        code: typeof message.code === 'number' ? message.code : null,
        ...(typeof message.signal === 'string' ? { signal: message.signal } : {}),
        ...(typeof message.error === 'string' ? { error: message.error } : {}),
      }
    : undefined;
}

function programEnvironment(
  input: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  if (process.platform !== 'win32') {
    return input;
  }
  const root = process.env.SystemRoot ?? process.env.windir;
  if (root === undefined || !path.isAbsolute(root)) {
    throw new Error('无法确定 Windows 系统目录。');
  }
  const env = Object.fromEntries(
    Object.entries(input).filter(([key]) => !['comspec', 'systemroot'].includes(key.toLowerCase())),
  );
  return { ...env, SystemRoot: root, ComSpec: path.join(root, 'System32', 'cmd.exe') };
}

function writeInput(stream: Writable | null, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (stream === null) {
      reject(new Error('外部程序输入已关闭。'));
      return;
    }
    stream.write(data, (error) => {
      if (error === null || error === undefined) {
        resolve();
      } else {
        reject(error);
      }
    });
  });
}
