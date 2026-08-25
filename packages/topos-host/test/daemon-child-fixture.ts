/**
 * **`daemon-outlives-shell.test.ts` 里扮演"后台服务"的那个真进程。**
 *
 * 它刻意只拉进三样东西：`outliveParent()`（本次改动的主语）、`acquireLock`（会话锁）、
 * `startHeartbeat`（判它是不是还转得动）。不起 `ToposHost`——那会把整套插件装配拖进来，
 * 而这条用例要证的是**进程生命周期**，不是装配。
 *
 * `DocStore` 在这里手写十几行，同样是为了少一条依赖：`@topos/core` 那份本地实现刻意
 * 不从包外拿得到（组合根之外不许造接缝），而绕道去装一个 `ToposHost` 只为了拿一个
 * 键值存储，会让这个夹具在一次与它无关的装配改动上莫名其妙地坏掉。
 *
 * 用法：`node <tsx> test/daemon-child-fixture.ts <home>`，**cwd 必须是包根**
 * （`@/` 的解析走那份 tsconfig 的 `paths`）。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { DocStore } from '@topos/core';

import { startHeartbeat } from '@/health/index.js';
import { outliveParent } from '@/parent-watchdog.js';
import { acquireLock } from '@/session-lock.js';

const home = process.argv[2];
if (home === undefined) {
  throw new Error('夹具要一个数据根');
}

function fileOf(key: string): string {
  return path.join(home as string, key);
}

const docs: DocStore = {
  read: async (key) => (existsSync(fileOf(key)) ? readFileSync(fileOf(key), 'utf8') : null),
  write: async (key, contents) => {
    mkdirSync(path.dirname(fileOf(key)), { recursive: true });
    writeFileSync(fileOf(key), contents);
  },
  exists: async (key) => existsSync(fileOf(key)),
  delete: async (key) => {
    const had = existsSync(fileOf(key));
    rmSync(fileOf(key), { force: true });
    return had;
  },
  list: async () => [],
};

/**
 * **这一行就是本次改动。** 命令行上带着 `--parent-pid`（壳传的），而它此刻只是一行日志：
 * 谁要是把看门狗加回来，下面那个 `setInterval` 就永远等不到第四拍，用例当场红。
 */
outliveParent(process.argv);

await acquireLock(docs, 's1', process.pid, { holder: 'daemon-child-fixture' });

const heartbeat = startHeartbeat({
  path: path.join(home, 'daemon-health.json'),
  pid: process.pid,
  supervision: 'on-demand',
  now: Date.now,
  beatIntervalMs: 25,
  scheduleIntervalMs: 1_000,
});

/*
 * 主循环：每一拍标一次"调度推进了"，并**往两条管子上各写一次**。
 *
 * 后面那半是有意的：壳一死，这两条管子的读端就关了，往里写就是一个没有监听者的
 * `'error'`——而 Node 22 对它的反应是把进程干掉。这条用例要证的正是那件事不再发生。
 */
setInterval(() => {
  heartbeat.markScheduled();
  process.stdout.write('tick\n');
  process.stderr.write('tick\n');
}, 25);

// 起来了。用例轮询这个文件拿本进程的 pid。
writeFileSync(path.join(home, 'started'), String(process.pid));
