import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Writable } from 'node:stream';
import type { DuplexProcess, ProcessExit, ProcessLaunch, ProcessSupervisor } from '../ports.js';
import { record } from '../providers/shared.js';
import { PROCESS_BOOTSTRAP } from './bootstrap.js';
import { createRequire } from 'node:module';
import { resolveProgram, programEnvironment } from './program.js';
import { validateBatchArguments } from './batch-arguments.js';

export function createNodeProcessSupervisor(): ProcessSupervisor {
  const active = new Set<DuplexProcess>();
  let disposed = false;
  return {
    async launch(options) {
      if (disposed) {
        throw new Error('外部进程监督器已关闭。');
      }
      const child = await launchManaged(options);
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
  const command = await resolveProgram(options.command, options.env);
  validateBatchArguments(command, options.args);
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
    const message = record(raw);
    if (message.type === 'exit') {
      reported = {
        code: typeof message.code === 'number' ? message.code : null,
        ...(typeof message.signal === 'string' ? { signal: message.signal } : {}),
        ...(typeof message.error === 'string' ? { error: message.error } : {}),
      };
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
