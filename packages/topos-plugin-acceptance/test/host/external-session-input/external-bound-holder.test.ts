/**
 * **绑定即写归属**（design §23.15 S-APP-12，C8-6 第一项）：固定执行引擎的会话在绑定那一刻就把
 * 归属事实写进会话日志，不等第一次认领。否则「绑定之后一句都没说就停用插件」那条会话，首句会
 * 落到主模型上——这正是 §10 已知口子里记着的那一条。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import { openSessionLog, SESSION_HOLDER_UNAVAILABLE_CODE, sessionHolderOf } from '@topos/core';
import { readExternalBinding, upsertExternalProfile } from '@topos/plugin-external-agent';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import { readSessionSummon } from '@/session-summon.js';

import { createEngineSession } from '../../fixtures/external-owner.js';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('绑定之后从未提交即停用插件：归属已在日志里，首句 fail-closed 且不进会话', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-bound-holder-'));
  const fixture = await externalWireFixture(home);
  const first = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    await first.createWorkspace('workspace', '工作空间');
    await upsertExternalProfile(first.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: process.execPath,
      enabled: true,
    });
    await createEngineSession(first, {
      workspaceId: 'workspace',
      sessionId: 'external',
      agent: 'codex',
      project: fixture.project,
    });
    const log = openSessionLog({
      store: (await first.workspaceOf('workspace')).events,
      sessionId: 'external',
    });
    // 一句都没提交：归属事实只能来自绑定这一刻。
    expect(sessionHolderOf(await log.records())).toBe('@topos/plugin-external-agent');
  } finally {
    await first.closePluginDataScopes();
    await first.releaseSessionLocks();
    first.dispose();
  }

  const restarted = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    pluginContributions: createPluginContributionRegistry(),
  });
  try {
    restarted.selectWorkspace('workspace');
    await expect(
      restarted.submit('external', '第一句', 'danger-full-access'),
    ).rejects.toMatchObject({
      code: SESSION_HOLDER_UNAVAILABLE_CODE,
      details: { pluginId: '@topos/plugin-external-agent' },
    });
    const log = openSessionLog({
      store: (await restarted.workspaceOf('workspace')).events,
      sessionId: 'external',
    });
    expect((await log.records()).some((record) => record.value.type === 'user.message')).toBe(
      false,
    );
  } finally {
    await restarted.releaseSessionLocks();
    restarted.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 30000);

it('固定引擎会话里召唤专家包被拒：只回错误码与归属插件标识，绑定原样留着', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-bound-summon-'));
  const fixture = await externalWireFixture(home);
  const host = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await upsertExternalProfile(host.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: process.execPath,
      enabled: true,
    });
    await createEngineSession(host, {
      workspaceId: 'workspace',
      sessionId: 'external',
      agent: 'codex',
      project: fixture.project,
    });

    const reply = (await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'summon.select',
      params: {
        workspaceId: 'workspace',
        sessionId: 'external',
        provider: 'expert-package',
        id: 'ui-designer',
      },
    })) as { error?: { data?: Record<string, unknown> } };
    const workspace = await host.workspaceOf('workspace');

    expect(reply.error?.data).toMatchObject({
      code: 'SUMMON_SESSION_HELD',
      pluginId: '@topos/plugin-external-agent',
    });
    expect(await readSessionSummon(workspace, 'external')).toBeUndefined();
    expect(
      await readExternalBinding(host.process.docs, 'external', {
        userId: host.userId,
        workspaceId: 'workspace',
      }),
    ).toMatchObject({ agent: 'codex' });
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 30000);
