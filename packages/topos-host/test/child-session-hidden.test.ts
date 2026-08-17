/**
 * **子代理的会话不是一条任务，不许出现在任务列表里。**
 *
 * 子代理跑在自己的会话上（`childSessionIdOf` → `${父会话}--sub-${子代理}`），而那份
 * 日志与用户的对话**住在同一个 `<ws>/sessions/` 目录**。`listSessions` 把盘上的目录
 * 一律列出来，于是 sidecar 一重启、界面一刷新，用户的任务列表里就多出几条裸 UUID：
 * 他从来没开过这些对话，点进去是一段他没说过的话。
 *
 * 更难认的是它长什么样：子代理会话的标识**以父会话标识开头**，而侧栏把长标识截断，
 * 于是屏幕上是两行一模一样的 `005b08c8-5f7e-4bf5-926e-fcb4f3…`——看着像一条重复，
 * 其实是父会话和它派出去的那个。用户实测截图里"任务 (4)"正是这么来的。
 *
 * 判据落在**宿主转出的列表**上：那是界面唯一的来源。
 *
 * 藏起来不等于丢掉：子代理的进展早就以 `subagent.*` 事件回到父会话的转录里
 * （那才是它该出现的地方），结论还带着可定位的 `locator` 进资料库。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { childSessionIdOf, openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-child-session-'));
  dirs.push(made);
  return made;
}

/** 往盘上种一条会话日志——`listSessions` 认的就是这个。 */
async function plant(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append([
    { type: 'session.started', sessionId },
  ] as never);
}

async function hostWithWorkspace(home: string): Promise<ToposHost> {
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  return host;
}

describe('任务列表只列用户的对话', () => {
  it('盘上的子代理会话不进列表，父会话照常在', async () => {
    const home = await tempHome();
    const host = await hostWithWorkspace(home);
    try {
      await plant(host, 'parent-1');
      await plant(host, childSessionIdOf('parent-1', 'sa-9'));

      const listed = (await host.listSessions('w1')).map((one) => one.sessionId);

      expect(listed).toContain('parent-1');
      expect(listed).not.toContain(childSessionIdOf('parent-1', 'sa-9'));
    } finally {
      host.dispose();
    }
  });

  it('内存里跑着的子代理会话同样不进列表', async () => {
    const home = await tempHome();
    const host = await hostWithWorkspace(home);
    try {
      await host.createSession('parent-1', 'w1');
      await host.createSession(childSessionIdOf('parent-1', 'sa-9'), 'w1');

      const listed = (await host.listSessions('w1')).map((one) => one.sessionId);

      // 只挡"从盘上恢复"那一路的话，正在跑的那个子代理照样冒出来——
      // 而它恰恰是用户最可能看见的那一个（它此刻正在动）。
      expect(listed).toEqual(['parent-1']);
    } finally {
      host.dispose();
    }
  });

  it('名字里带 sub 的普通会话不受牵连——判定的是格式，不是"含不含某个词"', async () => {
    const home = await tempHome();
    const host = await hostWithWorkspace(home);
    try {
      await plant(host, 'my-subway-notes');
      await plant(host, 'sub-1');

      const listed = (await host.listSessions('w1')).map((one) => one.sessionId);

      expect(listed).toContain('my-subway-notes');
      expect(listed).toContain('sub-1');
    } finally {
      host.dispose();
    }
  });
});
