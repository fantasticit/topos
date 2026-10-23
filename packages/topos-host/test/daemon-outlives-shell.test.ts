/**
 * **起壳、连上、杀壳，后台服务还在，会话锁没成孤儿。**
 *
 * ## 为什么这条必须是真进程
 *
 * 要证的那句话是"**壳退出时后台服务活下来**"，而它在进程内一个字节都验不出来：能杀死
 * 一个进程的那几条路（SIGHUP、管道 EPIPE、父进程消失）全都只在真进程之间成立。用替身
 * 模拟它们，等于把要测的那件事换成了我们对它的想象。
 *
 * 结构是三层，与产线形态同构：
 *
 * ```text
 *   vitest ──spawn──▶ 壳（一个普通 node 进程）──spawn──▶ 后台服务（夹具）
 *                       │                                    │
 *                       └── 被 SIGKILL                        └── 必须活下来
 * ```
 *
 * 壳被 `SIGKILL` 而不是被礼貌地关掉，是因为那正是原来那条保命逻辑存在的理由：
 * 壳正常退出会 `kill_sidecar`，但它被硬杀、被系统杀掉、或自己崩了的时候那条路一步都
 * 走不到。区别在于**结论反过来了**——从前的正确答案是"跟着死"，现在是"活下来"。
 *
 * ## "锁没成孤儿"在 daemon 化之后是什么意思
 *
 * 从前它的意思是"没有一把活 pid 的锁留在盘上"。现在那把锁**本来就该留着**——写它的
 * 进程正在继续跑后台作业。所以判据换成了三条一起看：锁的持有者是那个后台服务、那个
 * pid 活着、**且它还在推进**（心跳与"最后一次成功调度"两个时刻都在窗口内）。
 * 第三条是 §6 那套判据存在的全部理由：pid 活着这件事在这里一个字的分量都没有。
 *
 * ## 等待一律轮询
 *
 * `control/rules/coding-standards.md`：固定墙钟 `sleep` 不算等待。下面每一处等待的条件都是
 * "那件事真的发生了"，不是"过了 N 毫秒"。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { parseHeartbeat, readHealth } from '@/health/index.js';
import { isProcessAlive } from '@/process-alive.js';
import { readLock } from '@/session-lock.js';

import { pidsMentioning, reapDaemonFixture } from './daemon-fixture-process.js';
import { tempHome } from './support.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(PACKAGE_ROOT, 'test', 'daemon-child-fixture.ts');

/** 每个壳连同它的数据根：回收时按数据根扫掉整棵树，不信 `child.pid` 一个号。 */
const shells: Array<{ shell: ChildProcess; home: string }> = [];

afterEach(() => {
  for (const { shell, home } of shells.splice(0)) {
    reapDaemonFixture(shell, home);
  }
});

async function waitFor<T>(label: string, ready: () => T | undefined): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = ready();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > 20_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

/**
 * 起一个"壳"，让它 spawn 后台服务。
 *
 * 壳是一句 `node -e`：它 spawn 夹具、**把两条管子读干净**（不读的话 64 KiB 之后夹具会
 * 阻塞在写上，那是另一种故障，会把这条用例的失败信息指向错的地方），然后自己挂着不退。
 */
function startShell(home: string): ChildProcess {
  const source = [
    "const { spawn } = require('node:child_process');",
    'const [fixture, home, cwd] = process.argv.slice(1);',
    /*
     * **`--parent-pid` 写的是壳自己的 pid**，与产线一字不差（`lib.rs` 的 `spawn_host`
     * 传的就是 `std::process::id()`）。写成别的号——比如起壳的那个测试进程——这条用例
     * 就废了：它此后测的是"父进程没死的时候不自杀"，而那件事本来就不会发生。
     */
    "const child = spawn(process.execPath, ['--import', 'tsx', fixture, home, '--parent-pid', String(process.pid)], {",
    "  cwd, stdio: ['ignore', 'pipe', 'pipe'],",
    '});',
    'child.stdout.resume();',
    'child.stderr.resume();',
    'setInterval(() => {}, 1000);',
  ].join('\n');
  const shell = spawn(process.execPath, ['-e', source, FIXTURE, home, PACKAGE_ROOT], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  shell.stdout?.resume();
  shell.stderr?.resume();
  shells.push({ shell, home });
  return shell;
}

function heartbeatOf(home: string) {
  const file = path.join(home, 'daemon-health.json');
  if (!existsSync(file)) {
    return undefined;
  }
  try {
    return parseHeartbeat(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

describe('壳被硬杀之后', () => {
  it('后台服务还在、还在推进，会话锁仍是一把有主的活锁', async () => {
    const home = await tempHome();
    const shell = startShell(home);
    const shellPid = shell.pid;
    if (shellPid === undefined) {
      throw new Error('壳没起来');
    }

    const daemonPid = Number(
      await waitFor('后台服务起来', () => {
        const file = path.join(home, 'started');
        return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
      }),
    );

    // 起来的那一刻锁就是它的——这是"连上了"在本用例里的等价物。
    expect((await readLock(docsOf(home), 's1'))?.pid).toBe(daemonPid);

    process.kill(shellPid, 'SIGKILL');
    await waitFor('壳真的没了', () => (isProcessAlive(shellPid) ? undefined : true));

    /*
     * 判据不是"它还在进程表里"，而是"它在壳死掉**之后**又拍了一拍"。
     * 前者一个卡死的进程也满足，而那正是 §6 要认的那个形态。
     */
    const before = heartbeatOf(home);
    expect(before).toBeDefined();
    const after = await waitFor('壳没了之后又拍了一拍', () => {
      const now = heartbeatOf(home);
      return now !== undefined && before !== undefined && now.beatEpochMs > before.beatEpochMs
        ? now
        : undefined;
    });

    expect(after.pid).toBe(daemonPid);
    expect(isProcessAlive(daemonPid)).toBe(true);

    // 锁没成孤儿：持有者就是它，而它自认健康。
    const lock = await readLock(docsOf(home), 's1');
    expect(lock?.pid).toBe(daemonPid);
    expect(
      readHealth({ path: path.join(home, 'daemon-health.json'), nowEpochMs: Date.now() }).state,
    ).toBe('running');
  });
});

describe.skipIf(process.platform === 'win32')('收尾', () => {
  it('回收之后，数据根名下的进程一个都不剩', async () => {
    const home = await tempHome();
    const shell = startShell(home);
    await waitFor('后台服务起来', () =>
      existsSync(path.join(home, 'started')) ? true : undefined,
    );
    const before = pidsMentioning(home);
    expect(before.length).toBeGreaterThan(0);

    reapDaemonFixture(shell, home);
    await waitFor('全部退出', () =>
      before.every((pid) => !isProcessAlive(pid)) ? true : undefined,
    );

    expect(pidsMentioning(home)).toEqual([]);
  }, 90_000);
});

/**
 * 夹具那份手写 `DocStore` 的读侧。
 *
 * 只要 `read`——`readLock` 用得到的就这一个。造一个 `ToposHost` 来读一个 JSON 文件，
 * 会让这条用例在一次与它毫无关系的装配改动上变色。
 */
function docsOf(home: string) {
  return {
    read: async (key: string) => {
      const file = path.join(home, key);
      return existsSync(file) ? readFileSync(file, 'utf8') : null;
    },
    write: async () => undefined,
    exists: async () => false,
    delete: async () => false,
    list: async () => [],
  };
}
