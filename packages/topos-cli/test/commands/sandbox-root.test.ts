/**
 * **开跑之前补的那个目录，必须是子进程真正要用的那一个。**
 *
 * 命令行两条路都在开跑前 `mkdir` 一次（一次性模式在 `runtime.ts`，持续会话在
 * `repl-session.ts`），理由写在那两处的长注释里：沙箱根是**每一个子进程的工作目录**，
 * 目录不在盘上时 Node 的 `spawn` 报 `ENOENT`，而 `error.path` 指向**可执行文件**——
 * 于是命令工具报「进程未能启动：spawn /usr/bin/env ENOENT」，读起来像"这台机器没有
 * env 命令"，而那个文件好端端地在原地。失败分类是 `never-ran`，整轮当场终止。
 *
 * 补的却是 `workspace.scope.paths.files`。**那两个只在没给自定义根时才是同一个目录**
 * （`createWorkspaceScope`：`root` 不给才退回 `<wsid>/files`）。而 `topos ws new`
 * 建出来的工作空间落在 `~/topos/<id>` 并登记进 `config.json`，桌面端用户在界面上挑的
 * 文件夹同样如此——这时命令行会建出一个**没人用的** `<wsid>/files`，而真正的沙箱根
 * 仍然不在盘上。
 *
 * ## 判据
 *
 * 两条都要，缺一不可：
 *
 *  1. 登记的那个根**真的在盘上**（否则第一条命令必然以那句指错方向的话失败）；
 *  2. `<wsid>/files` **没有**被建出来——只断言第一条的话，一个"两个都建"的实现照样绿，
 *     而它留下的空目录会让人以为工作空间的文件在那儿。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { openReplSession } from '@/commands/repl-session.js';
import { createInProcessConnector } from '@/commands/connect.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

interface Fixture {
  readonly env: Readonly<Record<string, string>>;
  /** 用户自己挑的那个落点，已登记进 `config.json`，且**此刻不在盘上**。 */
  readonly root: string;
  /** 内置落点。它**不该**被建出来。 */
  readonly files: string;
}

/**
 * 造一个"根在别处"的工作空间，随后把那个目录删掉。
 *
 * 删是刻意的：新建那一刻当然会建一次，而本用例守的是**此后每一次开跑**——用户在
 * 文件管理器里把文件夹挪走、落点在一块没挂上的外部卷上、工作空间建于加上那句
 * mkdir 之前，三种情形都再普通不过。
 */
async function workspaceWithRootElsewhere(): Promise<Fixture> {
  const temp = home();
  const elsewhere = home();
  const root = path.join(elsewhere.home, '我的项目');
  const env = temp.env();
  const runtime = openProcess({ home: temp.home, env });
  let files: string;
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
      root,
    });
    files = workspace.scope.paths.files;
    // 登记进去的就是这个根；不是的话下面两条断言测的都不是同一件事。
    expect(workspace.scope.root).toBe(root);
    workspace.dispose();
  } finally {
    runtime.dispose();
  }
  fs.rmSync(root, { recursive: true, force: true });
  return { env, root, files };
}

describe('开跑前补的是沙箱根，不是 <wsid>/files', () => {
  it('一次性模式（topos run）', async () => {
    const fixture = await workspaceWithRootElsewhere();

    const code = await runCli(['run', '干点活', '--session', 'sess-root'], SILENT, {
      env: fixture.env,
      connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('好')]) }),
    });

    expect(code).toBe(0);
    expect([fs.existsSync(fixture.root), fs.existsSync(fixture.files)]).toEqual([true, false]);
  });

  it('持续会话（topos 无参进 REPL）', async () => {
    const fixture = await workspaceWithRootElsewhere();

    const session = await openReplSession({
      env: fixture.env,
      sessionId: 'sess-root-repl',
      modelTransport: fakeModel([saysTurn('好')]),
    });
    try {
      expect([fs.existsSync(fixture.root), fs.existsSync(fixture.files)]).toEqual([true, false]);
    } finally {
      session.dispose();
    }
  });
});
