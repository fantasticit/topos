/**
 * **入口身份真的被写进了盘上那份记录**（Wire 阶段）。
 *
 * `launcher-identity.ts` 自己那套用例只证明那次观测算得对，证明不了这条线接上了——
 * 而壳唯一读得到的东西就是盘上那份 `daemon.json`。没接上的形态是：函数有、用例有、
 * 导出有，**记录里那一栏永远是空的**，于是壳永远判不出版本漂移，这一整条等于没做。
 * 本仓点过这种形态的名（`orphanJobsOf`：三样都齐，全仓零调用者）。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { daemonEndpointPath } from '@/daemon-endpoint.js';
import { startDaemon, type DaemonHandle } from '@/main.js';

import { tempHome } from './support.js';

const running: DaemonHandle[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop().catch(() => undefined);
  }
});

/** 起一个真的后台服务，并把 stderr 丢掉——这份用例只看盘上留下了什么。 */
async function start(entry?: string): Promise<string> {
  const home = await tempHome();
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    argv: [],
    stderr: { write: () => true },
    ...(entry === undefined ? {} : { entry }),
  });
  running.push(daemon);
  return home;
}

async function launcherOnDisk(home: string): Promise<unknown> {
  const raw = JSON.parse(await readFile(daemonEndpointPath(home), 'utf8')) as {
    launcher?: unknown;
  };
  return raw.launcher;
}

describe('端点记录里的入口身份（接线）', () => {
  it('起来之后，记录里写的就是起它的那份入口', async () => {
    // 拿本文件当"入口"：它一定存在，而且路径与大小都是这次断言算得出来的。
    const entry = path.resolve('test/launcher-identity-wire.test.ts');
    const home = await start(entry);

    expect((await launcherOnDisk(home)) as { entry?: string } | undefined).toMatchObject({ entry });
  });

  /**
   * **入口说不出来时那一栏是空的，而不是一份编出来的身份。**
   *
   * 记录里留一份对不上的身份，壳会拿它判出"不是我这一版"，于是去停一个其实完全对得上
   * 的后台服务——比没有这一栏糟得多。
   */
  it('入口指向一个不存在的文件时，那一栏干脆不写', async () => {
    const home = await start(path.resolve('这个文件不存在.mjs'));

    expect(await launcherOnDisk(home)).toBeUndefined();
  });
});
