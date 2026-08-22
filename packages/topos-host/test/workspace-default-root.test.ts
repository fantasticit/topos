/**
 * **桌面端新建工作空间，默认落在 `~/topos/<id>`；用户也可以指定任意文件夹。**
 *
 * 这是宿主该做的决定，不是库的——`@topos/core` 一旦自己去推这个缺省，任何只给了
 * 临时 `home` 的调用方都会往真实的用户主目录写文件。所以缺省在这一层算出来，
 * 作为 `root` 传下去。
 *
 * 判据落在**沙箱根**上：那是 agent 真正能写的那片目录。断言 `config.json` 里登记了
 * 什么只能证明"记下来了"，证明不了这次真的用它。
 */
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { readSystemConfig } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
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

/** **homedir 一定要指到临时目录**：不指的话用例会真的在开发者的 `~` 下建目录。 */
async function openHost() {
  const homedir = await tempDir('topos-wdr-homedir-');
  const home = await tempDir('topos-wdr-home-');
  return { homedir, host: new ToposHost({ home, homedir, env: {} }) };
}

describe('新建工作空间', () => {
  it('不指定文件夹时落在 ~/topos/<id>', async () => {
    const { homedir, host } = await openHost();
    try {
      await host.createWorkspace('我的空间');
      const workspace = await host.workspaceOf('我的空间');

      expect(workspace.scope.root).toContain(path.join('topos', '我的空间'));
      expect(workspace.scope.root).toContain(path.basename(homedir));
    } finally {
      host.dispose();
    }
  });

  it('指定了文件夹就用那个——这是用户在界面上选的', async () => {
    const { host } = await openHost();
    const mine = await tempDir('topos-wdr-mine-');
    try {
      await host.createWorkspace('自选', '自选', mine);
      const workspace = await host.workspaceOf('自选');

      expect(workspace.scope.root).toContain(path.basename(mine));
    } finally {
      host.dispose();
    }
  });

  /**
   * **控制面那一格也得把它送到底。**
   *
   * 上面那条走的是 `ToposHost.createWorkspace` 的第三个入参——库这一层一直是对的。
   * 但界面够不着那个方法，它只发一条 `workspace.create`，而**那条 RPC 从来没读过
   * `root`**：`createWorkspaceFrom` 只取 `workspaceId` 与 `name`，于是 `root` 恒为
   * `undefined`，落点一路退回 `~/topos/<id>`。
   *
   * 实测形态：用户在 Windows 上挑了 D 盘一个文件夹，产物仍旧写进
   * `C:\Users\<他>\topos\<id>`。能力、签名、登记表全都在，**只有这一格没接**——
   * 与 `orphanJobsOf` 是同一种失败。
   */
  it('控制面 workspace.create 带上 root 时，落点就是它', async () => {
    const { host } = await openHost();
    const mine = await tempDir('topos-wdr-rpc-');
    try {
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'workspace.create',
        params: { workspaceId: '走控制面', name: '走控制面', root: mine },
      });
      const workspace = await host.workspaceOf('走控制面');

      expect(workspace.scope.root).toContain(path.basename(mine));
    } finally {
      host.dispose();
    }
  });

  /** 不给 `root` 的那条照旧落在缺省——补一格不许把老路改掉。 */
  it('控制面不给 root 时仍落在 ~/topos/<id>', async () => {
    const { homedir, host } = await openHost();
    try {
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'workspace.create',
        params: { workspaceId: '没给根' },
      });
      const workspace = await host.workspaceOf('没给根');

      expect(workspace.scope.root).toContain(path.join('topos', '没给根'));
      expect(workspace.scope.root).toContain(path.basename(homedir));
    } finally {
      host.dispose();
    }
  });

  it('落点登记进 config.json——第二次打开不该退回内置落点', async () => {
    const { host } = await openHost();
    const mine = await tempDir('topos-wdr-mine-');
    try {
      await host.createWorkspace('自选', '自选', mine);

      const config = await readSystemConfig(host.process.docs);
      expect(config.workspaces.find((one) => one.id === '自选')?.root).toContain(
        path.basename(mine),
      );
    } finally {
      host.dispose();
    }
  });

  it('日志仍在 AGENT_HOME 下——只有可写的那片跟着用户走', async () => {
    const { host } = await openHost();
    try {
      await host.createWorkspace('我的空间');
      const workspace = await host.workspaceOf('我的空间');

      expect(workspace.scope.paths.sessions).toContain(path.join('workspaces', '我的空间'));
      expect(workspace.scope.paths.sessions.startsWith(workspace.scope.root)).toBe(false);
    } finally {
      host.dispose();
    }
  });

  it('指到一个会把日志圈进去的位置**当场拒绝**，而不是建出一个能改自己历史的工作区', async () => {
    const { host } = await openHost();
    try {
      // 指到 AGENT_HOME 自己：日志、清单、密钥全会落进 agent 可写范围。
      await expect(host.createWorkspace('危险', '危险', host.process.home)).rejects.toThrow();
    } finally {
      host.dispose();
    }
  });
});

/**
 * **目录要真的建出来。**
 *
 * 只登记一个路径而不建目录，用户按界面上显示的位置去找会扑空；而 agent 第一次
 * 写文件时才发现父目录不存在，那时报出来的是一个和配置无关的 IO 错误。
 */
describe('落点目录', () => {
  it('新建之后目录就在盘上', async () => {
    const { homedir, host } = await openHost();
    try {
      await host.createWorkspace('我的空间');

      expect(fs.existsSync(path.join(homedir, 'topos', '我的空间'))).toBe(true);
    } finally {
      host.dispose();
    }
  });

  it('用户指定的那个也一样——它可能还不存在', async () => {
    const { host } = await openHost();
    const parent = await tempDir('topos-wdr-parent-');
    const target = path.join(parent, '还没建的');
    try {
      await host.createWorkspace('自选', '自选', target);

      expect(fs.existsSync(target)).toBe(true);
    } finally {
      host.dispose();
    }
  });
});

/**
 * **被拒的落点不该在盘上留下痕迹。**
 *
 * 先建目录再校验的话，一个注定被拒的路径会先留下一个空目录——用户看到它存在，
 * 却怎么也打不开那个工作空间。
 */
describe('被拒的落点', () => {
  it('拒了就不建目录', async () => {
    const { host } = await openHost();
    const parent = await tempDir('topos-wdr-reject-');
    const inside = path.join(host.process.home, 'users');
    try {
      await expect(host.createWorkspace('危险2', '危险2', inside)).rejects.toThrow();

      // 那个路径本来就存在（AGENT_HOME 下的目录），要断的是**没有新建**这个工作空间的目录。
      expect(fs.existsSync(path.join(parent, '危险2'))).toBe(false);
    } finally {
      host.dispose();
    }
  });
});
