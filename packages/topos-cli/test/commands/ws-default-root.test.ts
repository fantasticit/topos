/**
 * **`topos ws new` 建出来的工作空间落在 `~/topos/<id>`。**
 *
 * 与桌面端**同一个落点**：同一台机器上两个宿主建出来的工作空间不该一个在
 * `~/topos/`、一个在 `.topos` 深处——那样用户在命令行里建的东西，在桌面端的
 * 文件选择器里根本找不到。
 *
 * 缺省在宿主这一层算（`defaultWorkspaceRoot`），不是让 core 去推：core 一旦自己
 * 碰用户主目录，任何只给了临时 `home` 的调用方都会往真实的 `~` 写文件。
 */
import fs from 'node:fs';
import path from 'node:path';

import { readSystemConfig } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { openProcess } from '@/commands/runtime.js';
import { runCli } from '@/cli.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

const SILENT = { out: () => undefined, err: () => undefined };

describe('topos ws new', () => {
  it('沙箱根落在 ~/topos/<id>，且登记进 config.json', async () => {
    const temp = home();
    // **homedir 指到临时目录**：不指的话用例会真的在开发者的 `~` 下建目录。
    const fakeHomedir = home();

    const code = await runCli(['ws', 'new', '我的空间'], SILENT, {
      env: temp.env(),
      homedir: fakeHomedir.home,
    });

    expect(code).toBe(0);
    const runtime = openProcess({ home: temp.home, env: temp.env() });
    try {
      const config = await readSystemConfig(runtime.docs);
      const entry = config.workspaces.find((one) => one.id === '我的空间');
      expect(entry?.root).toContain(path.join('topos', '我的空间'));
      expect(entry?.root).toContain(path.basename(fakeHomedir.home));
    } finally {
      runtime.dispose();
    }
  });

  it('目录**真的建出来了**——登记一个不存在的路径等于没建', async () => {
    const temp = home();
    const fakeHomedir = home();

    await runCli(['ws', 'new', '我的空间'], SILENT, {
      env: temp.env(),
      homedir: fakeHomedir.home,
    });

    expect(fs.existsSync(path.join(fakeHomedir.home, 'topos', '我的空间'))).toBe(true);
  });

  it('日志仍在 AGENT_HOME 下——只有可写的那片跟着用户走', async () => {
    const temp = home();
    const fakeHomedir = home();

    await runCli(['ws', 'new', '我的空间'], SILENT, {
      env: temp.env(),
      homedir: fakeHomedir.home,
    });

    // 会话日志、清单留在数据根里；用户的项目文件在 `~/topos/` 下。
    expect(fs.existsSync(path.join(temp.home, 'users', 'local', 'workspaces', '我的空间'))).toBe(
      true,
    );
  });

  it('真实 ws new 只创建两个 Agent 与团队，不写扁平 workflow', async () => {
    const temp = home();
    const fakeHomedir = home();

    const code = await runCli(['ws', 'new', '我的空间'], SILENT, {
      env: temp.env(),
      homedir: fakeHomedir.home,
    });

    const workspace = path.join(temp.home, 'users', 'local', 'workspaces', '我的空间');
    expect(code).toBe(0);
    expect(
      [
        path.join('experts', 'reviewer.json'),
        path.join('experts', 'builder.json'),
        path.join('teams', 'demo', 'TEAM.md'),
      ].map((relative) => fs.existsSync(path.join(workspace, relative))),
    ).toEqual([true, true, true]);
    expect(fs.existsSync(path.join(workspace, 'workflows', 'look-first.md'))).toBe(false);
  });
});
