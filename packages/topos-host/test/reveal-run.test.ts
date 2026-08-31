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
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { HostError } from '@/errors.js';
import { revealArtifact } from '@topos/plugin-artifact';
import { revealPath, revealWorkspace, type RevealCommand } from '@/reveal.js';
import { artifactLibraryFor } from '@topos/plugin-artifact';

const dirs: string[] = [];
/**
 * 待收的替身进程。**登记在这里而不是在用例正文里收**：那条用例存在的理由就是"实现写
 * 坏了它会红"，而红的那一刻正文剩下的代码不会执行——于是每一次有人写坏 `revealPath`，
 * 他机器上就多一个 `PPID 1` 的永生进程，临时目录还已经被删了，事后连按什么 pid 收都查不到。
 */
const pidFiles: string[] = [];

afterEach(async () => {
  // 先收进程再删目录：pid 就写在那个目录里，顺序反了就再也找不到它。
  await Promise.all(pidFiles.splice(0).map((one) => killWhenWritten(one).catch(() => undefined)));
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

/**
 * 收掉那个替身进程。**轮询等 pid 落盘**，因为 `revealPath` 在 `spawn` 上就返回了——
 * 那一刻子进程可能还没跑到写文件那一行。这是轮询 tick，不是"睡 N 毫秒然后断言"。
 */
async function killWhenWritten(pidFile: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const pid = Number(await readFile(pidFile, 'utf8').catch(() => ''));
    if (Number.isInteger(pid) && pid > 0) {
      process.kill(pid);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('替身进程没有把 pid 写下来——它可能根本没起来');
}

async function openHost(): Promise<ToposHost> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-reveal-run-'));
  dirs.push(home);
  return new ToposHost({ home, homedir: home, env: {} });
}

describe('真的把窗口打开', () => {
  it('**不等它退出**——文件管理器常驻前台，等它等于把这次调用挂住', async () => {
    /*
     * 替身必须是一个**不会自己退出**的进程，否则这条用例没有区分力：拿
     * `node -e ''` 当替身的话，实现无论是在 `spawn` 上 resolve 还是改成在 `close`
     * 上 resolve，它都照样绿——而"不等它退出"正是这个函数唯一的行为约定。
     *
     * 子进程是 detached + unref 的，`revealPath` 不把它交出来，所以让它自己把 pid
     * 写在盘上，收尾时按 pid 收掉。真调 `open` / `xdg-open` 不行：那会在跑用例的人
     * 脸上弹出一个文件管理器窗口。
     */
    const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-reveal-wait-'));
    dirs.push(dir);
    const pidFile = path.join(dir, 'pid');
    pidFiles.push(pidFile);
    const script =
      `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));` +
      // 活得比这条用例久就行，不必永生。
      'setInterval(() => undefined, 1e9);' +
      /*
       * **自毁兜底。** `afterEach` 收不到它的情况是存在的（进程被 SIGKILL、跑用例的人
       * 按了 Ctrl-C、vitest 自己崩了），而那时没有任何代码还能替它收尾。这一句不依赖
       * 测试框架走到任何收尾路径。
       */
      'setTimeout(() => process.exit(0), 60_000);';

    // 等它退出的实现会在这里挂到用例超时为止。
    await expect(
      revealPath({ command: process.execPath, args: ['-e', script] }),
    ).resolves.toBeUndefined();
  });

  it('起不来就报出来——这是用户唯一能据以行动的失败', async () => {
    const missing = path.join(os.tmpdir(), 'topos-no-such-file-manager');

    await expect(revealPath({ command: missing, args: [] })).rejects.toMatchObject({
      code: 'ENOENT',
    });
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
      const published = await artifactLibraryFor(workspace).publish({
        name: '报告.md',
        content: new TextEncoder().encode('正文'),
        mediaType: 'text/plain',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
      });

      const failed = await revealArtifact(workspace, published.id, async () => {
        throw new HostError('REVEAL_UNSUPPORTED', '当前平台不支持文件管理器。');
      }).catch((error: unknown) => error);

      expect(failed).toBeInstanceOf(HostError);
      expect((failed as HostError).code).toBe('REVEAL_UNSUPPORTED');
    } finally {
      host.dispose();
    }
  });
});

/**
 * **揭示一个工作区的文件夹。**
 *
 * 用户在侧栏和工作区菜单上看得到工作区的名字，却没有任何入口能到达它在盘上的位置——
 * 而那正是他放材料、取产物的地方。与「揭示一件产物」共用同一条路（同一套命令、
 * 同一条"起不来才算失败"的约定），只是目标从一个文件换成了一个目录。
 *
 * **真跑起来那一下不在这里验**：那会在跑用例的人脸上弹出一个文件管理器窗口。
 * 执行口由调用方递进来，判据落在**它算出来要揭示哪个路径**上。
 */
describe('揭示一个工作区', () => {
  it('揭示的是这个工作区自己的根目录', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      const workspace = await host.workspaceOf('w1');
      const ran: RevealCommand[] = [];

      const result = await revealWorkspace(workspace, {
        platform: 'darwin',
        run: async (command) => {
          ran.push(command);
        },
      });

      expect(result.path).toBe(workspace.scope.root);
      // 目录不是文件：`open -R` 是"选中它"，对一个目录该做的是把它打开。
      expect(ran).toEqual([{ command: 'open', args: [workspace.scope.root] }]);
    } finally {
      host.dispose();
    }
  });

  it('平台认不出时明说，不硬造一条命令去跑', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      const workspace = await host.workspaceOf('w1');
      const ran: RevealCommand[] = [];

      const failed = await revealWorkspace(workspace, {
        platform: 'sunos',
        run: async (command) => {
          ran.push(command);
        },
      }).catch((error: unknown) => error);

      expect(failed).toBeInstanceOf(HostError);
      expect((failed as HostError).code).toBe('REVEAL_UNSUPPORTED');
      expect(ran).toEqual([]);
    } finally {
      host.dispose();
    }
  });

  /**
   * **目录不在了要说出口**，不能退到某个上级路径：工作区根可能被用户挪走、删掉，
   * 或者它所在的卷根本没挂上。打开一个"最接近的"目录，用户会以为自己的东西都没了。
   */
  it('工作区目录不在了就报出来，不退到别的路径', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      const workspace = await host.workspaceOf('w1');
      await rm(workspace.scope.root, { recursive: true, force: true });

      const failed = await revealWorkspace(workspace, {
        platform: 'darwin',
        run: async () => undefined,
      }).catch((error: unknown) => error);

      expect(failed).toBeInstanceOf(HostError);
      expect((failed as HostError).code).toBe('WORKSPACE_ROOT_MISSING');
    } finally {
      host.dispose();
    }
  });
});
