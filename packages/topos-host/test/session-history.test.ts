/**
 * 重启之后，**盘上已有的会话仍然列得出来**。
 *
 * ## 这条是被实测逼出来的
 *
 * 会话表是一个纯内存 `Map`（`session-table.ts`），进程一重启就空了，而
 * `<ws>/sessions/` 底下那些日志从来没人枚举——用户重开客户端，昨天的对话
 * 一条都不在，尽管字节全都还在盘上。他看到的是"数据没了"。
 *
 * ## 判据
 *
 *  1. 新起的 host 列得出上一次留下的会话；
 *  2. **活的那份优先**：同一个会话既在内存里跑着、又在盘上有日志时，
 *     列出来的必须是带着 `run` 与真实 `phase` 的那一份，而不是被历史盖成 `idle`；
 *  3. 历史会话的 `phase` 是 `idle`——它没有在跑，谎报一个 `running` 会让界面
 *     一直转圈等一个永远不会来的事件。
 */
import { describe, expect, it } from 'vitest';

import { openWorkspace, tempHome, withHost } from './support.js';
import { ToposHost } from '@/host.js';

/** 在一个 home 上留下一条会话日志，然后把 host 关掉——模拟"上次用完退出了"。 */
async function leaveSession(home: string, sessionId: string): Promise<void> {
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    const workspace = await host.workspaceOf('w1');
    const { openSessionContext } = await import('@topos/core');
    const session = openSessionContext(workspace, { sessionId });
    try {
      await session.log.append([{ type: 'user.message', text: '昨天说的事' }]);
    } finally {
      session.dispose();
    }
  } finally {
    host.dispose();
  }
}

describe('重启后不丢会话历史', () => {
  it('新起的 host 列得出上一次留下的会话', async () => {
    const home = await tempHome();
    await leaveSession(home, 's-yesterday');

    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      host.selectWorkspace('w1');
      const listed = await host.listSessions();

      expect(listed.map((session) => session.sessionId)).toContain('s-yesterday');
    } finally {
      host.dispose();
    }
  });

  it('历史会话报 idle——谎报 running 会让界面等一个永远不来的事件', async () => {
    const home = await tempHome();
    await leaveSession(home, 's-old');

    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      host.selectWorkspace('w1');
      const listed = await host.listSessions();
      const found = listed.find((session) => session.sessionId === 's-old');

      expect(found?.phase).toBe('idle');
      expect(found?.run).toBeUndefined();
    } finally {
      host.dispose();
    }
  });

  it('**活的那份优先**：正在跑的会话不被盘上的历史盖成 idle', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s-live', 'w1');
      host.sessions.setPhase('s-live', 'running', { runId: 'r1', lastSeq: 3 });

      const listed = await host.listSessions();
      const found = listed.find((session) => session.sessionId === 's-live');

      expect(found?.phase).toBe('running');
      expect(found?.run?.runId).toBe('r1');
    });
  });

  it('同一个会话不列两次', async () => {
    const home = await tempHome();
    await leaveSession(home, 's-dup');

    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      host.selectWorkspace('w1');
      await host.createSession('s-dup', 'w1');
      const listed = await host.listSessions();

      expect(listed.filter((session) => session.sessionId === 's-dup')).toHaveLength(1);
    } finally {
      host.dispose();
    }
  });
});
