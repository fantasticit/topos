/**
 * **打开一个已登记的工作空间，沙箱根必须在盘上。**
 *
 * 新建那一刻建目录（`workspace-default-root.test.ts`）只覆盖了工作空间的第一天。
 * 此后每一次启动走的都是 `workspaceOf`，而它此前只解析路径、不碰盘。于是这三种
 * 再普通不过的情形都会让沙箱根消失：工作空间建于加上那句 mkdir 之前、用户在
 * 文件管理器里把那个文件夹删了或挪走了、落点在一块没挂上的外部卷上。
 *
 * ## 后果为什么这么重
 *
 * 沙箱根是**子进程的工作目录**。目录不存在时 Node 的 spawn 报 `ENOENT`，而
 * `error.path` 指向那个可执行文件——于是 `Bash` 报的是「spawn /usr/bin/env ENOENT」，
 * `Glob` 报的是「查找进程未能启动：spawn /usr/bin/find ENOENT」。两句话都在说
 * "这台机器上没有 env / find"，而那两个文件明明就在那儿。
 *
 * 而 `launch-failed` 的失败分类是 `never-ran` → **终止整轮**（重试确实无意义）。
 * 用户看见的形态是"刚说一句话就整轮停了"，手上却拿着一句指错方向的错误。
 * 实测原话：「工具 Bash 的调用 … 根本没有执行（launch-failed）」。
 *
 * 命令行两条路径早就补上了这一句（`runtime.ts` 与 `repl-session.ts` 各一处，
 * 都在**开跑之前**而不是建的时候），桌面宿主漏了。同一台机器上两个客户端对
 * "这个工作区能不能跑命令"给出不同结论，正是本仓反复禁止的那种分叉。
 *
 * ## 断言为什么落在 spawn 上
 *
 * 断言「目录存在」只证明有人建了个目录，证明不了**它就是子进程要用的那个**。
 * 这里以 `scope.root` 为 cwd 真起一个进程——那正是失败发生的地方。
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(made);
  return made;
}

/**
 * 以 `cwd` 起一个进程，回报 spawn 本身成没成。
 *
 * 跑的是 `process.execPath`（当前这个 node）：`/usr/bin/env` 在 Windows 上不存在，
 * 而这条用例要判的是**工作目录**，不是这台机器上有哪些命令。
 */
function spawnErrorIn(cwd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', ''], { cwd, stdio: 'ignore' });
    child.on('error', (error: Error) => {
      resolve(error.message);
    });
    child.on('spawn', () => {
      child.kill();
      resolve(undefined);
    });
  });
}

/** **homedir 一定要指到临时目录**：不指的话用例会真的在开发者的 `~` 下建目录。 */
async function openHost(fixed?: { home: string; homedir: string }) {
  const home = fixed?.home ?? (await tempDir('topos-wro-home-'));
  const homedir = fixed?.homedir ?? (await tempDir('topos-wro-homedir-'));
  return { home, homedir, host: new ToposHost({ home, homedir, env: {} }) };
}

describe('沙箱根在打开时补齐', () => {
  it('应用未重启时工作区仍在缓存中，目录被移走后再次使用仍能启动命令', async () => {
    const { host } = await openHost();
    try {
      await host.createWorkspace('缓存中的空间');
      const first = await host.workspaceOf('缓存中的空间');
      await rm(first.scope.root, { recursive: true, force: true });
      expect(await spawnErrorIn(first.scope.root)).toBeDefined();

      const cached = await host.workspaceOf('缓存中的空间');

      expect(cached).toBe(first);
      expect(await spawnErrorIn(cached.scope.root)).toBeUndefined();
    } finally {
      host.dispose();
    }
  });

  it('工作空间还在、目录被删了，再打开时目录回来，命令起得来', async () => {
    const first = await openHost();
    let root: string;
    try {
      await first.host.createWorkspace('我的空间');
      root = (await first.host.workspaceOf('我的空间')).scope.root;
    } finally {
      first.host.dispose();
    }
    // 用户在文件管理器里把它删了——工作空间的登记、日志、清单都还在。
    await rm(root, { recursive: true, force: true });
    expect(await spawnErrorIn(root)).toBeDefined();

    const second = await openHost({ home: first.home, homedir: first.homedir });
    try {
      const workspace = await second.host.workspaceOf('我的空间');

      expect(workspace.scope.root).toBe(root);
      expect(await spawnErrorIn(workspace.scope.root)).toBeUndefined();
    } finally {
      second.host.dispose();
    }
  });

  /**
   * **补不齐也不许把工作空间连坐掉。**
   *
   * 这一句是**机会性补齐**，不是打开工作空间的前提：会话日志、清单、产物索引全都
   * 住在 AGENT_HOME 下，一条也不依赖沙箱根。让 mkdir 的失败往外抛的话，一个落点
   * 被占住、权限不够或所在卷没挂上的工作空间会连列都列不出来——而 `listWorkspaces`
   * 是挨个打开的，于是**一个坏的会让用户一个工作空间都看不见**。
   *
   * 那比改动前更糟：改动前它至少列得出、进得去、看得了历史，只是跑不了命令。
   * 补齐失败之后的处境与改动前**一模一样**，不该额外付出任何代价。
   */
  it('落点被一个文件占住：列得出来、打得开，只是命令仍然跑不了', async () => {
    const parent = await tempDir('topos-wro-blocked-');
    const taken = path.join(parent, '被占住的');
    const first = await openHost();
    try {
      await first.host.createWorkspace('自选', '自选', taken);
      await first.host.createWorkspace('好的');
    } finally {
      first.host.dispose();
    }
    await rm(taken, { recursive: true, force: true });
    await writeFile(taken, '这是个文件，不是目录');

    const second = await openHost({ home: first.home, homedir: first.homedir });
    try {
      await expect(second.host.workspaceOf('自选')).resolves.toBeDefined();
      expect((await second.host.listWorkspaces()).map((one) => one.id)).toContain('好的');
    } finally {
      second.host.dispose();
    }
  });

  it('用户自己挑的落点也一样——它更可能被挪走', async () => {
    const parent = await tempDir('topos-wro-parent-');
    const mine = path.join(parent, '我的项目');
    const first = await openHost();
    try {
      await first.host.createWorkspace('自选', '自选', mine);
    } finally {
      first.host.dispose();
    }
    await rm(mine, { recursive: true, force: true });

    const second = await openHost({ home: first.home, homedir: first.homedir });
    try {
      const workspace = await second.host.workspaceOf('自选');

      expect(await spawnErrorIn(workspace.scope.root)).toBeUndefined();
    } finally {
      second.host.dispose();
    }
  });
});
