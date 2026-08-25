/**
 * **端点记录带上「起我的是哪一份」，且这一栏坏了不许拖垮整份记录。**
 *
 * 壳靠这一栏判"跑着的这个后台服务是不是我这一版"（理由见 `launcher-identity.ts`）。
 * 两条边界方向相反，缺一条就换来一种新的坏法：
 *
 *  1. **写得进、读得回**——否则壳永远判不出版本漂移，这一整条等于没做；
 *  2. **老记录读回来照样合法**——这一栏是次版本增补，上一版后台服务写的记录里没有
 *     它。判成 `malformed` 的话，用户升级到新壳的那一刻，一个跑得好好的后台服务
 *     突然连不上了，而那正是这条改动要修的问题的**加重版**。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { launcherIdentityOf } from '@/launcher-identity.js';
import { daemonEndpointPath, readDaemonEndpoint, writeDaemonEndpoint } from '@/daemon-endpoint.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});

async function tempHome(): Promise<string> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-endpoint-'));
  dirs.push(home);
  return home;
}

const BASE = { address: '127.0.0.1', pid: process.pid, port: 4321 } as const;

describe('端点记录里的入口身份', () => {
  it('写进去的那一份，读回来一字不差', async () => {
    const home = await tempHome();
    const entry = path.join(home, 'topos-host.mjs');
    await writeFile(entry, '// 入口\n');
    const launcher = await launcherIdentityOf(entry);

    await writeDaemonEndpoint(home, { ...BASE, launcher });
    const read = await readDaemonEndpoint(home, { alive: () => true });

    expect(read.state === 'consumed' ? read.endpoint.launcher : undefined).toEqual(launcher);
  });

  it('上一版后台服务写的记录（没有这一栏）照样读得回来', async () => {
    const home = await tempHome();
    await writeDaemonEndpoint(home, BASE);
    const read = await readDaemonEndpoint(home, { alive: () => true });

    expect([read.state, read.state === 'consumed' ? read.endpoint.launcher : 'x']).toEqual([
      'consumed',
      undefined,
    ]);
  });

  /**
   * **这一栏坏了只丢这一栏。** 它不参与连接安全（地址、凭据那两条才是），
   * 而把整份记录判成认不出，代价是一个活着的后台服务连不上——比"这一次判不出版本"
   * 严重得多。
   */
  it('这一栏是坏的时，丢掉它而不是丢掉整份记录', async () => {
    const home = await tempHome();
    await writeDaemonEndpoint(home, BASE);
    const file = daemonEndpointPath(home);
    await writeFile(
      file,
      `${JSON.stringify({ v: 2, ...BASE, launcher: { entry: 42, size: '大' } })}\n`,
    );
    const read = await readDaemonEndpoint(home, { alive: () => true });

    expect([read.state, read.state === 'consumed' ? read.endpoint.launcher : 'x']).toEqual([
      'consumed',
      undefined,
    ]);
  });
});
