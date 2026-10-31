/**
 * **`daemon-stdin-fixture.ts` 的拉起与回收——所有退出路径共用这一处。**
 *
 * 夹具是 TypeScript，子进程里没有 vite 的解析，得靠 `tsx`。**不许用 `tsx/cli` 那个
 * 包装器**：它自己再 `spawn` 一个真正跑夹具的 node，`child.pid` 只是包装器；对包装器
 * `SIGKILL`（它不转发）真实子进程就被过继给 launchd（ppid=1），而 `stdin: 'ignore'`
 * 那一路的后台服务读到的是立即 EOF 却被要求照旧活着，于是永远不退。本机实测累积
 * 过数十个这样的孤儿，最久活了数天。
 *
 * 所以：用 `node --import tsx` 把夹具跑在**同一个进程**里（`child.pid` 就是真身），
 * 回收时再按「数据根出现在命令行里」扫一遍兜底。
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isProcessAlive } from '@/process-alive.js';

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE = path.join(PACKAGE_ROOT, 'test', 'daemon-stdin-fixture.ts');

/** 起夹具进程。`extra` 是数据根之后的附加参数。 */
export function spawnDaemonFixture(
  home: string,
  stdin: 'pipe' | 'ignore',
  extra: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): ChildProcess {
  return spawn(process.execPath, ['--import', 'tsx', FIXTURE, home, ...extra], {
    cwd: PACKAGE_ROOT,
    env,
    stdio: [stdin, 'ignore', 'pipe'],
  });
}

/** 命令行里带着这个数据根的所有进程（POSIX）；Windows 上退化为只认 `child.pid`。 */
export function pidsMentioning(home: string): number[] {
  if (process.platform === 'win32') {
    return [];
  }
  const table = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
  const pids: number[] = [];
  for (const line of table.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match !== null && match[2]?.includes(home) === true && Number(match[1]) !== process.pid) {
      pids.push(Number(match[1]));
    }
  }
  return pids;
}

/** 回收：杀 `child`，再扫掉一切命令行里带着这个数据根的残余。 */
export function reapDaemonFixture(child: ChildProcess, home: string | undefined): void {
  if (child.pid !== undefined && isProcessAlive(child.pid)) {
    child.kill('SIGKILL');
  }
  if (home === undefined) {
    return;
  }
  for (const pid of pidsMentioning(home)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // 已经没了。
    }
  }
}
