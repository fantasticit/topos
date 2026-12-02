/**
 * 按轮执行：点了本机编程助手引擎的一句由插件按轮认领，**不写归属事实**，会话仍可换回主模型。
 * 宿主重启之后插件缺席，再点引擎的一句被拒绝（`SESSION_ENGINE_UNCLAIMED`），**不落到主模型**，
 * 也不写下这一句。
 */
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import { openSessionLog, sessionHolderOf } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { EXTERNAL_AGENT_OWNER, engineSubmit } from '../../fixtures/external-engine-submit.js';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('按轮认领不写归属；重启后插件缺席，点引擎的一句 fail-closed 且不交主模型', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-held-session-'));
  const fixture = await externalWireFixture(home);
  const first = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    await first.createWorkspace('workspace', '工作空间');
    await first.createSession('external', 'workspace');
    await engineSubmit(first, 'external', 'first');
    await expect
      .poll(
        async () =>
          access(path.join(fixture.project, 'started')).then(
            () => true,
            () => false,
          ),
        { timeout: 10000 },
      )
      .toBe(true);
    const log = openSessionLog({
      store: (await first.workspaceOf('workspace')).events,
      sessionId: 'external',
    });
    expect(sessionHolderOf(await log.records())).toBeUndefined();
    first.interruptSession('external');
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
    await expect(engineSubmit(restarted, 'external', '继续')).rejects.toMatchObject({
      code: 'SESSION_ENGINE_UNCLAIMED',
      details: { pluginId: EXTERNAL_AGENT_OWNER },
    });
    const log = openSessionLog({
      store: (await restarted.workspaceOf('workspace')).events,
      sessionId: 'external',
    });
    expect(
      (await log.records()).some(
        (record) => record.value.type === 'user.message' && record.value.text === '继续',
      ),
    ).toBe(false);
  } finally {
    await restarted.releaseSessionLocks();
    restarted.dispose();
    // 被中断的外部进程收尾时还在写任务目录：给删除留重试余地。
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 30000);
