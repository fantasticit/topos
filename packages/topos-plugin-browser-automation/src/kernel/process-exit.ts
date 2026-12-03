/**
 * 等浏览器进程真正退出。
 *
 * 正常关闭的应答回来时，浏览器的进程还要过一小会儿才全部消失；这时就重启或删资料目录，
 * 会撞上还没写完的文件。所以关闭之后按资料目录匹配进程，轮询到一个不剩。
 *
 * 强杀是最后手段：刚写入的 Cookie 在落盘之前遇到强杀会丢，所以只在宽限期过后才用，
 * 而且只杀 `--user-data-dir` 恰好是本资料目录的进程，绝不会碰到用户日常的浏览器。
 *
 * **Windows 未验证**：那里不匹配进程也不强杀，只信任驱动层的正常关闭，如实答 `unverified`。
 */
import { execFile } from 'node:child_process';

export type ExitOutcome = 'exited' | 'killed' | 'unverified';

export interface WaitForExitInput {
  readonly profileDir: string;
  readonly platform?: string;
  readonly graceMs?: number;
  readonly pollMs?: number;
  readonly list?: (profileDir: string) => Promise<readonly number[]>;
  readonly kill?: (pid: number) => void;
}

const DEFAULT_GRACE_MS = 8_000;
const DEFAULT_POLL_MS = 50;
/** 强杀之后再等多久；到点仍在也不再纠缠。 */
const AFTER_KILL_MS = 3_000;

/** 从 `ps -o pid=,command=` 的输出里挑出该资料目录的进程。 */
export function parseProfileProcesses(output: string, profileDir: string): number[] {
  const needle = `--user-data-dir=${profileDir}`;
  const pids: number[] = [];
  for (const line of output.split('\n')) {
    const at = line.indexOf(needle);
    if (at < 0) {
      continue;
    }
    // 参数后面必须是分隔或行尾，否则是另一个前缀相同的目录。
    const after = line[at + needle.length];
    const pid = Number(/^\s*(\d+)\s/u.exec(line)?.[1]);
    if ((after === undefined || after === ' ') && Number.isInteger(pid)) {
      pids.push(pid);
    }
  }
  return pids;
}

export function listProfileProcesses(profileDir: string): Promise<number[]> {
  return new Promise((resolve) => {
    execFile(
      'ps',
      ['-axww', '-o', 'pid=,command='],
      { maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout) => resolve(error === null ? parseProfileProcesses(stdout, profileDir) : []),
    );
  });
}

function forceKill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // 进程已经不在。
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitForProfileExit(input: WaitForExitInput): Promise<ExitOutcome> {
  if ((input.platform ?? process.platform) === 'win32') {
    return 'unverified';
  }
  const list = input.list ?? listProfileProcesses;
  const kill = input.kill ?? forceKill;
  const pollMs = input.pollMs ?? DEFAULT_POLL_MS;
  const graceEnds = Date.now() + (input.graceMs ?? DEFAULT_GRACE_MS);
  let remaining = await list(input.profileDir);
  while (remaining.length > 0 && Date.now() < graceEnds) {
    await pause(pollMs);
    remaining = await list(input.profileDir);
  }
  if (remaining.length === 0) {
    return 'exited';
  }
  remaining.forEach(kill);
  const killEnds = Date.now() + AFTER_KILL_MS;
  while ((await list(input.profileDir)).length > 0 && Date.now() < killEnds) {
    await pause(pollMs);
  }
  return 'killed';
}
