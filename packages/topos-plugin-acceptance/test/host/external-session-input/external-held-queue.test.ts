/**
 * **宿主重启后，External 一激活就为自己占着的会话报一份队列快照**（S-APP-14 的另一半）。
 *
 * 平台在归属插件发布快照之前把这类会话的排队条画成「正在恢复」占位；一条安静的固定引擎会话此前会
 * 一直停在占位上，因为 External 只在任务状态变化时发布。判据：重启后打开会话，队列信封从带
 * `restoring` 变为真实快照（空队列也报），不需要任何一句新输入。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { upsertExternalProfile } from '@topos/plugin-external-agent';

import { openHostPluginUserScope } from '@/plugin-data-scopes.js';
import type { AgentEnvelope } from '@/types.js';

import { createEngineSession } from '../../fixtures/external-owner.js';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('重启后打开固定引擎会话：排队条从「正在恢复」变为 External 报来的真实快照（空队列也报）', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-held-queue-'));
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
