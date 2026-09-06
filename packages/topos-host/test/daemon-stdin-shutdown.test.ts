/**
 * **壳握着的那根管子，两个方向都得算数。**
 *
 * 壳与后台服务之间只有一条壳够得着的关停通道：stdin。它上面有两件事，各对应一种
 * 真实的死法：
 *
 *  1. **一行 `shutdown`**——壳正常退出（用户关窗）时发的那一行；
 *  2. **写端关闭（EOF）**——壳被 `SIGKILL`（活动监视器里强制退出、系统 OOM、崩溃）时
 *     那条"发一行再等你退"的路一步都走不到，而写端随进程消失是内核保证的。
 *
 * 两条都必须走**完整的收场**，而不只是"进程没了"：判据落在 `daemon.json` 上——
 * 它是收场七步里的**最后一件事**（停调度 → 关监听 → 还会话锁 → 停心跳 → 拆运行时 →
 * 删记录），删掉了就说明前面几步一步没落。硬杀得到的是这七步之前就断电：会话锁留在
 * 盘上冒充"上次崩了"，`daemon.json` 指着一个死进程。**只断言进程没了，这两者分不开。**
 *
 * ## 为什么必须是真进程
 *
 * `startDaemon` 刻意不碰 stdin（那七步要测得出来），这两根接线只存在于 `startFromArgv`
 * 里。在进程内验它，等于把要测的那两行绕过去。
 *
 * ## 第三条：另一头没人就不许认 EOF
 *
 * `topos daemon start` 那一路上 stdin 是终端或 `/dev/null`，**读到的是立即 EOF**。
 * 少了这个条件，那条路上的后台服务会在起来的那一刻当场自杀。这一条是本轮最容易写错
 * 的地方，所以它在这里有一个**真进程**的判据，而不只是 `parent-watchdog.test.ts` 里
 * 那条注入替身的单测。
 *
 * ## 这里的 `'pipe'` 不是产线那种管子，而这恰恰是它非在这儿不可的理由
 *
 * Node 在 POSIX 上给子进程开的是 `socketpair(2)`（fd 0 是 `S_IFSOCK`），Rust 的
 * `Stdio::piped()` 开的是 `pipe(2)`（`S_IFIFO`）。判据只认 `isFIFO` 的那一版**在产线
 * 上是对的、在这条用例上当场红**——一条只有真机才走得到的分叉。两种形态在
 * `fdHasPeer` 里都算数，而这条用例是其中一种的唯一守卫。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { isProcessAlive } from '@/process-alive.js';

import { tempHome } from './support.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(PACKAGE_ROOT, 'test', 'daemon-stdin-fixture.ts');
/** 夹具是 TypeScript，子进程里没有 vite 的解析——用仓库根上那份 `tsx`。 */
const TSX = createRequire(import.meta.url).resolve('tsx/cli');

const started: ChildProcess[] = [];

afterEach(() => {
  for (const one of started.splice(0)) {
    one.kill('SIGKILL');
  }
});

/** 等一个条件成立。**不许"睡 N 毫秒然后直接断言"**（`rules/coding-standards.md`）。 */
async function waitFor<T>(label: string, ready: () => T | undefined): Promise<T> {
  const begun = Date.now();
  for (;;) {
    const value = ready();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - begun > 60_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

interface Running {
  readonly child: ChildProcess;
  readonly record: string;
  readonly endpoint: { readonly port: number; readonly bootstrap?: string };
  readonly noise: () => string;
}

/**
 * 起一个真的后台服务，等它把连接记录写出来。
 *
 * `stdin` 那一格由调用方给：`'pipe'` 对应壳拉起来的那一路（另一头握在起它的那个进程
 * 手里），`'ignore'` 对应 `topos daemon start` 那一路（终端或 `/dev/null`，另一头没人）。
 */
async function startDaemonProcess(stdin: 'pipe' | 'ignore'): Promise<Running> {
  const home = await tempHome();
  const child = spawn(process.execPath, [TSX, FIXTURE, home], {
    cwd: PACKAGE_ROOT,
    stdio: [stdin, 'ignore', 'pipe'],
  });
  started.push(child);
  const chunks: string[] = [];
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => chunks.push(chunk));
  const noise = (): string => chunks.join('');
  const record = path.join(home, 'daemon.json');
  const endpoint = await waitFor('后台服务写出连接记录', () => {
    if (child.exitCode !== null) {
      throw new Error(`后台服务没起来就退了（${String(child.exitCode)}）：${noise()}`);
    }
    if (!existsSync(record)) {
      return undefined;
    }
    try {
      return JSON.parse(readFileSync(record, 'utf8')) as Running['endpoint'];
    } catch {
      return undefined; // 正在写，下一拍再读。
    }
  });
  return { child, record, endpoint, noise };
}

/** 等它退出，把退出码交出来。 */
function exitCodeOf(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    child.once('exit', (code) => resolve(code));
  });
}

describe('stdin 的另一头握在起它的那个进程手里（壳拉起来的那一路）', () => {
  it.skipIf(process.platform === 'win32')(
    '启动期间收到 SIGTERM 也完整收场',
    async () => {
      const home = await tempHome();
      const child = spawn(process.execPath, [TSX, FIXTURE, home, 'stop-during-startup'], {
        cwd: PACKAGE_ROOT,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      started.push(child);
      const chunks: string[] = [];
      child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
      const code = await exitCodeOf(child);

      expect(code, chunks.join('')).toBe(0);
      expect(existsSync(path.join(home, 'daemon.json'))).toBe(false);
    },
    90_000,
  );

  it('一行 `shutdown` 之后走完整收场：记录已删、退出码是 0', async () => {
    const one = await startDaemonProcess('pipe');

    // **只写那一行，不关管子**：这是壳的第一步，它要能单独把事办成。
    one.child.stdin?.write('shutdown\n');
    const code = await exitCodeOf(one.child);

    expect(code, one.noise()).toBe(0);
    expect(existsSync(one.record), '收场没走完：连接记录还躺在盘上').toBe(false);
  }, 90_000);

  /**
   * **写端一关就收场——这是壳被强杀时唯一还成立的那条路。**
   *
   * 一个字都没写：EOF 本身就是"起我的那个人已经不在了"这句话。
   */
  it('写端关闭之后同样走完整收场', async () => {
    const one = await startDaemonProcess('pipe');

    one.child.stdin?.end();
    const code = await exitCodeOf(one.child);

    expect(code, one.noise()).toBe(0);
    expect(existsSync(one.record), '收场没走完：连接记录还躺在盘上').toBe(false);
  }, 90_000);
});

describe('stdin 的另一头没有人（`topos daemon start` 那一路）', () => {
  /**
   * `'ignore'` 给的是 `/dev/null`，读到的是**立即 EOF**——而它必须照旧活着。
   *
   * 判据不是"它还在进程表里"（一个卡死的进程也满足），而是**它还在应答**：
   * 拿盘上那份引导凭据真兑一次，200 才算数。
   */
  it('立即 EOF 也不算数：它照旧活着、照旧应答', async () => {
    const one = await startDaemonProcess('ignore');

    const answer = await fetch(`http://127.0.0.1:${String(one.endpoint.port)}/bootstrap`, {
      method: 'POST',
      headers: { 'x-topos-bootstrap': String(one.endpoint.bootstrap) },
    });

    expect(answer.status, one.noise()).toBe(200);
    expect(isProcessAlive(one.child.pid ?? 0)).toBe(true);
    expect(existsSync(one.record)).toBe(true);
  }, 90_000);
});
