import type { ProcessExit, ProcessSupervisor } from '../ports.js';

export interface CapturedProcess extends ProcessExit {
  readonly stdout: Buffer;
  readonly stderr: Buffer;
}

export async function capture(
  supervisor: ProcessSupervisor,
  command: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
  input?: string,
): Promise<CapturedProcess> {
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let bytes = 0;
  let exceeded = false;
  const collect = (chunks: Buffer[], data: Uint8Array) => {
    bytes += data.length;
    if (bytes > 32 * 1024 * 1024) {
      exceeded = true;
      return;
    }
    chunks.push(Buffer.from(data));
  };
  const child = await supervisor.launch({
    command,
    args,
    cwd,
    env,
    stdout: (data) => collect(stdout, data),
    stderr: (data) => collect(stderr, data),
  });
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void child.stop();
  }, 30_000);
  try {
    if (input !== undefined) {
      await child.write(input);
    }
    child.end();
    const result = await child.exited;
    if (timedOut || exceeded) {
      throw new Error('外部命令超时或输出超过上限。');
    }
    return { ...result, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) };
  } finally {
    clearTimeout(timeout);
    await child.stop();
  }
}
