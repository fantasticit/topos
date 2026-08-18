/**
 * 「在文件夹中显示」真跑起来那一段。
 *
 * `revealCommandOf` 只是算出一条命令，`reveal.test.ts` 已经逐平台守住了它。这里守的是
 * 剩下那两件**只有真跑一次才暴露**的事：
 *
 *  1. **起不起得来是唯一如实报得出的失败。** 文件管理器可能常驻前台，等它退出等于把
 *     这次调用挂住；所以只等 `spawn` 这一下。没装 `xdg-open`、平台不认——那是用户能
 *     据以行动的信息，吞掉它界面上就只剩「点了没反应」。
 *  2. **揭示的是哪件产物由宿主说了算。** 客户端只说得出产物标识；认不出的标识、
 *     揭示不了的平台，都必须当场拒绝而不是退化成一个可疑的默认路径。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { HostError } from '@/errors.js';
import { revealArtifact } from '@/library-rpc.js';
import { revealPath } from '@/reveal.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost(): Promise<ToposHost> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-reveal-run-'));
  dirs.push(home);
  return new ToposHost({ home, homedir: home, env: {} });
}

describe('真的把窗口打开', () => {
  it('起得来就算成功，不等它退出', async () => {
    /*
     * 拿 node 自己当替身：它一定在、一定起得来，且立刻退出。真调 `open` / `xdg-open`
     * 会在跑用例的人脸上弹出一个文件管理器窗口——那不是测试该干的事。
     */
    await expect(
      revealPath({ command: process.execPath, args: ['-e', ''], okExitCodes: [0] }),
    ).resolves.toBeUndefined();
  });

  it('起不来就报出来——这是用户唯一能据以行动的失败', async () => {
    const missing = path.join(os.tmpdir(), 'topos-no-such-file-manager');

    await expect(
      revealPath({ command: missing, args: [], okExitCodes: [0] }),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('揭示一件产物', () => {
  it('认不出的产物标识当场拒绝，而不是退到某个默认路径', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      const workspace = await host.workspaceOf('w1');

      await expect(revealArtifact(workspace, '从来没有过')).rejects.toMatchObject({
        code: 'LIBRARY_MISSING',
      });
    } finally {
      host.dispose();
    }
  });

  it('平台认不出时明说，不硬造一条命令去跑', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      const workspace = await host.workspaceOf('w1');
      const published = await workspace.artifacts.publish({
        name: '报告.md',
        content: new TextEncoder().encode('正文'),
        mediaType: 'text/plain',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
      });

      const failed = await revealArtifact(workspace, published.id, 'sunos').catch(
        (error: unknown) => error,
      );

      expect(failed).toBeInstanceOf(HostError);
      expect((failed as HostError).code).toBe('REVEAL_UNSUPPORTED');
    } finally {
      host.dispose();
    }
  });
});
