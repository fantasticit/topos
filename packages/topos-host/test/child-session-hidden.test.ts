/**
 * **派生会话不是一条任务，不许出现在任务列表里。**
 *
 * 宿主只认派生会话的**格式**（core `derivedSessionIdOf` → `${父会话}--${记号}-${本地标识}`，
 * design §23.10），不认具体插件，所以这里的记号一律是合成的 `alpha` / `beta`——它们在目录里
 * 无人登记，照样要挡：一个已被卸载的插件留下的派生日志同样不是用户开的对话。产线插件的真实
 * 标识由 `plugin-acceptance` 的 `derived-session-wire` 穿真实目录验证。
 *
 * 以下是这条判据的来由：子代理跑在自己的会话上，而那份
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

import { derivedSessionIdOf, openSessionLog } from '@topos/core';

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
  it('盘上的派生会话不进列表，父会话照常在', async () => {
    const home = await tempHome();
    const host = await hostWithWorkspace(home);
    try {
      await plant(host, 'parent-1');
      await plant(host, derivedSessionIdOf('parent-1', 'alpha', 'sa-9'));

      const listed = (await host.listSessions('w1')).map((one) => one.sessionId);

      expect(listed).toContain('parent-1');
      expect(listed).not.toContain(derivedSessionIdOf('parent-1', 'alpha', 'sa-9'));
    } finally {
      host.dispose();
    }
  });

  it('内存里跑着的派生会话同样不进列表', async () => {
    const home = await tempHome();
    const host = await hostWithWorkspace(home);
    try {
      await host.createSession('parent-1', 'w1');
      await host.createSession(derivedSessionIdOf('parent-1', 'alpha', 'sa-9'), 'w1');

      const listed = (await host.listSessions('w1')).map((one) => one.sessionId);

      // 只挡"从盘上恢复"那一路的话，正在跑的那个子代理照样冒出来——
      // 而它恰恰是用户最可能看见的那一个（它此刻正在动）。
      expect(listed).toEqual(['parent-1']);
    } finally {
      host.dispose();
    }
  });

  /**
   * **另一种派生会话同样要挡，只挡一种等于没挡。**
   *
   * 本地标识以转义段开头（`-e6…`，逐字节转义的中文名就是这样）时，拼出来的标识里会多一个
   * `--e6-` 形状的伪记号；解析必须跳过它认出真正的记号。从前只挡一种派生会话的后果是：
   * 派了一次团队之后，任务列表里多出几条以父会话标识打头的记录，而统计那一侧
   * （`session-logs.ts` 的 `isDerivedSessionId`）两种都挡，同一个宿主的两处对
   * "这是不是用户的对话"给出相反答案。
   */
  it('本地标识以转义段开头的派生会话同样不进列表——同一条判据', async () => {
    const home = await tempHome();
    const host = await hostWithWorkspace(home);
    try {
      await plant(host, 'parent-2');
      await plant(host, derivedSessionIdOf('parent-2', 'beta', '-e6-92-b0.k1'));

      const listed = (await host.listSessions('w1')).map((one) => one.sessionId);

      expect(listed).toContain('parent-2');
      expect(listed).not.toContain(derivedSessionIdOf('parent-2', 'beta', '-e6-92-b0.k1'));
    } finally {
      host.dispose();
    }
  });

  it('内存里跑着的、本地标识以转义段开头的派生会话同样不进列表', async () => {
    const home = await tempHome();
    const host = await hostWithWorkspace(home);
    try {
      await host.createSession('parent-2', 'w1');
      await host.createSession(derivedSessionIdOf('parent-2', 'beta', '-e6-92-b0.k1'), 'w1');

      const listed = (await host.listSessions('w1')).map((one) => one.sessionId);

      expect(listed).toEqual(['parent-2']);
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
