/**
 * **端点记录要说得出「起我的是哪一份」。**
 *
 * ## 用户报的现象
 *
 * 「退出应用后台进程还在，导致我想启动新的绿色免安装包都无法启动对应最新的 host 进程。」
 *
 * 壳退出时后台服务是**故意活下来的**（后台作业要在关掉应用之后继续跑）。而壳启动时
 * 决定"连现有的还是拉一个新的"，判据只有一条：`daemon.json` 够不够得着
 * （`EndpointRead::is_reachable`）。够得着就复用——**不管那是哪一版**。
 *
 * 于是换了新包之后，新界面连的是旧后台服务，而这件事界面上一个字都不说。
 * 版本号那条路是死的：`HOST_VERSION` 写死 `'0.0.1'`、全仓零消费者，比也比不出来。
 *
 * ## 判据为什么是入口文件，不是版本号
 *
 * 版本号要靠**发版纪律**才涨，而这个仓库的纪律已经证明了它不涨。入口文件是两边都能
 * 对同一个文件系统对象做的**同样一次观测**：壳知道自己要执行哪一份
 * （`Launcher.leading[0]`），后台服务知道自己是被哪一份起来的（`process.argv[1]`）。
 * 换目录（免安装包放到别处）路径就变，原地覆盖 mtime 就变。
 *
 * **它挡不住什么，如实记**：有人把新版原样覆盖上去、且文件系统保留了原 mtime 与
 * 大小时判不出来。那时的表现退回今天的样子（复用旧的），不会更糟。
 */
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { launcherIdentityOf } from '@/launcher-identity.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});

async function tempEntry(body: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-launcher-'));
  dirs.push(dir);
  const entry = path.join(dir, 'topos-host.mjs');
  await writeFile(entry, body);
  return entry;
}

describe('起后台服务的那份入口', () => {
  it('照实报出它的路径、时刻与大小——壳拿这三样比对自己那一份', async () => {
    const entry = await tempEntry('// 一份入口\n');
    const stats = await stat(entry);

    expect(await launcherIdentityOf(entry)).toEqual({
      entry,
      mtimeMs: stats.mtimeMs,
      size: stats.size,
    });
  });

  it('说不出就是说不出：路径缺席时不编一份', async () => {
    expect(await launcherIdentityOf(undefined)).toBeUndefined();
  });

  /**
   * **文件不在也不编。** 记录里有一份**不存在**的入口，比没有这一栏更糟：壳会拿它
   * 与自己那份比，比出"不是同一份"，于是去停一个其实完全对得上的后台服务。
   * 缺席的含义是"这一侧说不出来"，那时壳的正确处置是不动它。
   */
  it('文件不在时不编一份', async () => {
    const entry = await tempEntry('x');
    await rm(entry);

    expect(await launcherIdentityOf(entry)).toBeUndefined();
  });

  it('给的是相对路径也报出绝对路径——壳那边拿到的是绝对路径', async () => {
    const entry = await tempEntry('// 一份入口\n');
    const relative = path.relative(process.cwd(), entry);

    expect((await launcherIdentityOf(relative))?.entry).toBe(entry);
  });
});
