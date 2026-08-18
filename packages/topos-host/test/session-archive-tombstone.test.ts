/**
 * **归档的退化路径：只写得下墓碑时，列表照样不许把它冒回来。**
 *
 * `archiveSession` 首选把会话目录整段删掉（`events.drop`）。但那是事件存储的**可选**
 * 能力——`typeof workspace.events.drop === 'function'` 这句判断存在的理由就是它可能
 * 没有。给不出 `drop` 的存储走的是另一条路：写一份归档标记，日志留在盘上。
 *
 * 两条路必须给出**同一个可见结果**。只测首选那条的话，退化路径断了没有任何地方会响：
 * 用户点了归档，行消失了，重启之后它自己回来了——而这正是归档这个功能唯一的失败形态。
 *
 * **守的是标记那一半，不是分支选择那一半。** 这里直接调 `markSessionArchived`，
 * 因为本机的事件存储有 `drop`，构造一个没有 `drop` 的要伪造整个存储面。
 * 所以「`archiveSession` 在缺 `drop` 时会走到这条路」仍然没有用例——记在这里，
 * 不要把它当成测过了。
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { isSessionArchived, markSessionArchived } from '@/archived-sessions.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost(): Promise<ToposHost> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-archive-tomb-'));
  dirs.push(home);
  return new ToposHost({ home, homedir: home, env: {} });
}

/** 让盘上真有一份日志——没有日志的会话本来就不会被列表捞回来，那样测不到东西。 */
async function plant(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append([
    { type: 'session.started', sessionId },
    { type: 'user.message', text: '发过一句' },
  ] as never);
}

describe('归档标记这条退化路径', () => {
  it('带标记的会话不进列表，哪怕它的日志还整整齐齐躺在盘上', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      host.selectWorkspace('w1');
      await host.createSession('s1', 'w1');
      await plant(host, 's1');
      const workspace = await host.workspaceOf('w1');

      await markSessionArchived(workspace, 's1');
      // 从内存表里拿掉，逼 `listSessions` 走"从盘上捞回历史会话"那条路。
      host.dispose();
      const reopened = new ToposHost({ home: workspace.process.home, homedir: '', env: {} });
      try {
        const listed = await reopened.listSessions('w1');

        expect(listed.map((one) => one.sessionId)).not.toContain('s1');
        // 日志没被删——这条路留的是墓碑，不是删除。两者混同会让"归档"变成"销毁"。
        expect(await readdir(path.join(workspace.scope.paths.sessions, 's1'))).not.toEqual([]);
      } finally {
        reopened.dispose();
      }
    } finally {
      host.dispose();
    }
  });

  it('没打过标记的会话照旧列得出来——标记是判据本身，不是摆设', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      host.selectWorkspace('w1');
      await host.createSession('s2', 'w1');
      await plant(host, 's2');
      const workspace = await host.workspaceOf('w1');

      expect(await isSessionArchived(workspace, 's2')).toBe(false);
      expect((await host.listSessions('w1')).map((one) => one.sessionId)).toContain('s2');
    } finally {
      host.dispose();
    }
  });
});
