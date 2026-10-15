/**
 * 用户作用域宿主资源（`PLUGIN_USER_RUNTIME_CAPABILITY`）的「新建会话」：插件交来的准备在会话进列表、
 * 通知客户端之前跑；准备失败整条撤回——不在内存表里、不在列表里、会话锁放掉、一帧都没广播。
 */
import { expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { hostUserRuntimeAccess } from '@/plugin-user-runtime.js';
import { readLock } from '@/session-lock.js';
import type { AgentEnvelope } from '@/types.js';

import { disposeTestHost, tempHome } from './support.js';

it('准备失败整条撤回：内存、列表、锁与广播都不留这条会话', async () => {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w', '工作区');
    const seen: AgentEnvelope[] = [];
    const release = host.onEnvelope((envelope) => {
      seen.push(envelope);
    });
    const runtime = hostUserRuntimeAccess(host).open();
    let attempted: string | undefined;

    await expect(
      runtime.createSession('w', {
        prepare: async (sessionId) => {
          attempted = sessionId;
          throw new Error('PREPARE_FAILED');
        },
      }),
    ).rejects.toThrow('PREPARE_FAILED');

    expect(attempted).toBeDefined();
    expect(host.sessions.get(attempted!)).toBeUndefined();
    expect((await host.listSessions('w')).map((session) => session.sessionId)).toEqual([]);
    expect(await readLock(host.process.docs, attempted!)).toBeNull();
    expect(seen.filter((envelope) => envelope.type === 'session')).toEqual([]);
    release();
  } finally {
    await disposeTestHost(host, home);
  }
});

it('准备成功后才进列表，返回的就是准备时那条会话', async () => {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w', '工作区');
    const runtime = hostUserRuntimeAccess(host).open();
    const prepared: string[] = [];

    const sessionId = await runtime.createSession('w', {
      prepare: async (id) => {
        prepared.push(id);
        expect(host.sessions.get(id)).toBeDefined();
      },
    });

    expect(prepared).toEqual([sessionId]);
    expect((await host.listSessions('w')).map((session) => session.sessionId)).toEqual([sessionId]);
  } finally {
    await disposeTestHost(host, home);
  }
});
