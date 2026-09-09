/**
 * **归档过的任务不许再冒回任务列表。**
 *
 * 归档只从内存表拿掉会话；`listSessions` 却会把盘上有日志的目录再列回来。
 * 用户发过一句之后点右侧归档，行还在——看起来像按钮坏了。
 *
 * 判据落在宿主转出的列表上：那是侧栏唯一的来源。
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { isSessionArchived } from '@/archived-sessions.js';
import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-archive-list-'));
  dirs.push(made);
  return made;
}

async function plant(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append([
    { type: 'session.started', sessionId },
    { type: 'user.message', text: '发过一句' },
  ] as never);
}

describe('归档过的会话不进任务列表', () => {
  it('落过日志之后归档，列表里不再出现', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.createWorkspace('w1', 'w1');
      host.selectWorkspace('w1');
      await host.createSession('s1', 'w1');
      await plant(host, 's1');
      await host.archiveSession('s1');

      expect((await host.listSessions('w1')).map((one) => one.sessionId)).not.toContain('s1');
    } finally {
      host.dispose();
    }
  });

  /*
   * **这条用例从前断言的是反面**（「归档后会话目录从盘上拿走，不只写墓碑」）。
   *
   * 它忠实记录了当时的实现：`archiveSession` 只要事件存储给得出 `drop` 就把整条会话流
   * 删掉，而本地存储恰好给得出——于是桌面端那枚看着像"收起来"的按钮做的是销毁，
   * 界面上没有一处说出这件事，也没有任何一条路能找回来。
   *
   * 归档页（`openspec/changes/topos-archived-tasks`）要的正是那些字节，所以语义换了个方向：
   * **归档只打标记，拿走字节的只有永久删除那一条路**（`archived-tasks.test.ts` 守着它）。
   */
  it('归档只写标记，日志留在盘上——归档不是销毁', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.createWorkspace('w1', 'w1');
      host.selectWorkspace('w1');
      await host.createSession('s1', 'w1');
      await plant(host, 's1');
      const workspace = await host.workspaceOf('w1');
      const dir = path.join(workspace.scope.paths.sessions, 's1');
      await host.archiveSession('s1');

      expect(await readdir(dir)).not.toEqual([]);
      expect(await isSessionArchived(workspace, 's1')).toBe(true);
    } finally {
      host.dispose();
    }
  });
});
