/**
 * **委派会话绑定失败即撤回**（C8-7 回归修复）：owner 的会话工厂把绑定交给宿主在会话进列表之前做
 * （`PluginUserRuntime.createSession` 的 `prepare`）。真实宿主 + 真实 External：绑定失败时列表里没有这条
 * 会话、会话日志一条都没有、绑定文档不在；绑定成功时会话带着归属进列表。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sessionHolderOf } from '@topos/core';
import { EXTERNAL_AGENT_PLUGIN_ID, upsertExternalProfile } from '@topos/plugin-external-agent';
import { expect, it } from 'vitest';

import { hostUserRuntimeAccess } from '@/plugin-user-runtime.js';

import { externalCall, sessionOf } from '../fixtures/external-owner.js';
import { ToposHost } from '../fixtures/external-test-host.js';

it('绑定失败：列表、会话日志与绑定都不留这条会话；绑定成功才带着归属进列表', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-bind-rollback-'));
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await upsertExternalProfile(host.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
    });
    const runtime = hostUserRuntimeAccess(host).open();
    const bindTo = (agent: string) => async (sessionId: string) => {
      await externalCall(host, 'external-agent.session.bind', {
        workspaceId: 'workspace',
        sessionId,
        agent,
        project: home,
      });
    };

    let failed: string | undefined;
    await expect(
      runtime.createSession('workspace', {
        prepare: async (sessionId) => {
          failed = sessionId;
          await bindTo('missing')(sessionId);
        },
      }),
    ).rejects.toThrow();
    expect((await host.listSessions('workspace')).map((one) => one.sessionId)).toEqual([]);
    expect(await (await sessionOf(host, 'workspace', failed!)).log.records()).toEqual([]);
    expect(
      await externalCall(host, 'external-agent.binding', {
        workspaceId: 'workspace',
        sessionId: failed,
      }),
    ).toBeNull();

    const bound = await runtime.createSession('workspace', { prepare: bindTo('codex') });
    expect((await host.listSessions('workspace')).map((one) => one.sessionId)).toEqual([bound]);
    expect(sessionHolderOf(await (await sessionOf(host, 'workspace', bound)).log.records())).toBe(
      EXTERNAL_AGENT_PLUGIN_ID,
    );
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
