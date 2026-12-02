/**
 * **宿主重启后，本机编程助手插件一激活就为自己占着的会话报一份队列快照**（S-APP-14 的另一半）。
 *
 * 平台在归属插件发布快照之前把这类会话的排队条画成「正在恢复」占位；一条安静的引擎会话此前会
 * 一直停在占位上，因为插件只在任务状态变化时发布。判据：重启后打开会话，队列信封从带
 * `restoring` 变为真实快照（空队列也报），不需要任何一句新输入。
 *
 * 按轮执行起引擎不再写归属，「占着的会话」只剩按轮执行之前留下的旧会话：这里在引擎答过一句后
 * 补一条归属事实来模拟它。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { openSessionLog, sessionHolderEvent } from '@topos/core';

import { openHostPluginUserScope } from '@/plugin-data-scopes.js';
import type { AgentEnvelope } from '@/types.js';

import { EXTERNAL_AGENT_OWNER, engineSubmit } from '../../fixtures/external-engine-submit.js';
import { externalTasks } from '../../fixtures/external-owner.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('重启后打开引擎会话：排队条从「正在恢复」变为插件报来的真实快照（空队列也报）', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-held-queue-'));
  const fixture = await externalWireFixture(home);
  await writeFile(path.join(fixture.project, 'release'), '');
  const first = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    await first.createWorkspace('workspace', '工作空间');
    await first.createSession('external', 'workspace');
    await engineSubmit(first, 'external', '第一句');
    await pollExternal(async () => (await externalTasks(first, 'external'))[0]?.status, {
      timeout: 10000,
    }).toBe('completed');
    await openSessionLog({
      store: (await first.workspaceOf('workspace')).events,
      sessionId: 'external',
    }).append([sessionHolderEvent(EXTERNAL_AGENT_OWNER, Date.now())]);
  } finally {
    await first.closePluginDataScopes();
    await first.releaseSessionLocks();
    first.dispose();
  }

  const restarted = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    restarted.selectWorkspace('workspace');
    const queues: AgentEnvelope[] = [];
    const listener = (envelope: AgentEnvelope) => {
      if (envelope.type === 'queue') {
        queues.push(envelope);
      }
    };
    const stop = restarted.onEnvelope(listener);
    try {
      await openHostPluginUserScope(restarted);
      await restarted.takeoverSession('external');
      await restarted.attach(listener, 'external');
      await vi.waitFor(
        () => {
          expect(queues.at(-1)).toEqual({ type: 'queue', sessionId: 'external', items: [] });
        },
        { timeout: 10000 },
      );
    } finally {
      stop();
    }
  } finally {
    await restarted.closePluginDataScopes();
    await restarted.releaseSessionLocks();
    restarted.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 30000);
