/**
 * **端到端：命令行建的东西，桌面端看得见；桌面端配的模型，命令行用得上。**
 *
 * 这一条跨两个包，因此单独成立：`topos-cli` 与 `topos-host` 各自的用例全绿，也不代表
 * 它们落在同一个用户目录下——那正是此前的实际状态。用户报的现象是"我在命令行里建的
 * 工作区，在桌面端一个都看不到"，而两边的测试当时都是绿的。
 *
 * 这里不引 `topos-cli`（那会造出一条包间依赖）。做法是**照命令行的落盘形态直接造**：
 * 引导文件 `~/.topos/home.json` 与用户目录下的工作区。判据是桌面宿主能不能读到它们。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SYSTEM_CONFIG_KEY, type SystemConfig } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { resolveStartup } from '@/main.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(made);
  return made;
}

/** 照命令行的形态写引导文件：`topos setup` 之后 `~/.topos/home.json` 就长这样。 */
async function plantBootstrap(homedir: string, record: unknown): Promise<void> {
  await mkdir(path.join(homedir, '.topos'), { recursive: true });
  await writeFile(path.join(homedir, '.topos', 'home.json'), JSON.stringify(record), 'utf8');
}

describe('命令行与桌面端共用一套数据', () => {
  it('命令行建的工作区，桌面端列得出来', async () => {
    const homedir = await tempDir('topos-x-homedir-');
    const dataRoot = await tempDir('topos-x-data-');
    await plantBootstrap(homedir, { home: dataRoot, user: '小明' });

    // 命令行那一侧：以 `小明` 的身份建一个工作区。
    const asCli = new ToposHost({ home: dataRoot, homedir: dataRoot, userId: '小明', env: {} });
    try {
      await asCli.createWorkspace('命令行建的', '命令行建的');
    } finally {
      asCli.dispose();
    }

    // 桌面端那一侧：只知道 `homedir`，其余全靠解析。
    const target = resolveStartup([], {}, { homedir });
    const asDesktop = new ToposHost({ home: target.home, homedir, userId: target.userId, env: {} });
    try {
      const listed = await asDesktop.listWorkspaces();

      // 用户名一分叉，这里就是空的——而界面上没有任何东西说得出为什么。
      expect(listed.map((one) => one.id)).toContain('命令行建的');
    } finally {
      asDesktop.dispose();
    }
  });

  it('桌面端配的模型档案，命令行读的是同一份文件', async () => {
    const homedir = await tempDir('topos-x-homedir-');
    const dataRoot = await tempDir('topos-x-data-');
    await plantBootstrap(homedir, { home: dataRoot, user: '小明' });

    const target = resolveStartup([], {}, { homedir });
    const host = new ToposHost({ home: target.home, homedir, userId: target.userId, env: {} });
    try {
      await host.upsertModel(
        {
          id: 'p1',
          displayName: '桌面端配的',
          baseUrl: 'http://127.0.0.1:8080',
          model: '共用模型',
          fillUsage: [],
        },
        'sk-共用',
      );
      await host.selectModel('p1');
    } finally {
      host.dispose();
    }

    /*
     * 命令行读的就是这个文件（`<home>/config.json` 的 `models` 段）。
     *
     * 断言落在**文件本身**上而不是 `listModels()` 的返回值：后者只能证明"写进去的
     * 读得出来"，而两个宿主各写各的文件时它照样成立——那正是此前"配了两遍"的形态。
     */
    const reader = new ToposHost({ home: dataRoot, homedir: dataRoot, userId: '小明', env: {} });
    try {
      const raw = await reader.process.docs.read(SYSTEM_CONFIG_KEY);
      const config = JSON.parse(raw ?? 'null') as SystemConfig;

      expect(config.models.currentId).toBe('p1');
      expect(config.models.profiles[0]?.remoteModelId).toBe('共用模型');
    } finally {
      reader.dispose();
    }
  });

  it('当前选中哪个工作区仍各记各的——那一条才是要解耦的', async () => {
    const homedir = await tempDir('topos-x-homedir-');
    const dataRoot = await tempDir('topos-x-data-');
    await plantBootstrap(homedir, { home: dataRoot, user: '小明' });

    const host = new ToposHost({ home: dataRoot, homedir: dataRoot, userId: '小明', env: {} });
    try {
      await host.createWorkspace('甲', '甲');
      await host.createWorkspace('乙', '乙');
      await host.rememberWorkspace('乙');

      // 桌面端记的是自己那份（`desktop/config.json`），不写进引导文件——
      // 写进去的话，命令行 `ws use` 与桌面端点一下会互相顶掉。
      expect((await host.desktopSettings()).workspaceId).toBe('乙');
    } finally {
      host.dispose();
    }
  });
});
