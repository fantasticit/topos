/**
 * 用量上限登记从用户运行时到 control 的整条读路（切片 C4-1）：真实的 `createExternalOwnedRuntime`
 * 里任务执行用的那一份登记，经运行时门面、用户作用域 control 交给恢复行；control 只认本插件的引擎。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import type { PluginControlContext, PluginDataScopeHandle } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { createExternalHostFacade, createExternalOwnedRuntime } from '@/node/host-runtime.js';
import { createUsageLimitControl, USAGE_LIMIT_METHOD } from '@/quota/usage-limit-control.js';

function scope(): PluginDataScopeHandle {
  return {
    assertActive() {
      return { plugin: { id: '@topos/plugin-local-engines', version: '0.0.1', generation: 1 } };
    },
  } as PluginDataScopeHandle;
}

const context = { userScope: scope(), workspaceId: 'workspace-a' } as PluginControlContext;

async function rig() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-usage-limit-'));
  const processContext = createProcessContext({ home, homedir: home });
  const open = (workspaceId: string) =>
    openWorkspaceContext(processContext, { userId: 'local', workspaceId, createIfMissing: true });
  const runtime = createExternalOwnedRuntime({
    context: processContext,
    userId: 'local',
    lifecycleId: 'lifecycle',
    pid: process.pid,
    env: { HOME: home },
    processes: {
      access: {
        launch: () => Promise.reject(new Error('本用例不起进程')),
      },
      close: async () => {},
    },
    ownerAlive: () => false,
    openWorkspace: open,
    openSession: async (workspaceId, sessionId) =>
      openSessionContext(await open(workspaceId), { sessionId }),
    abortConversations: () => undefined,
    emitWork: () => () => undefined,
    notify: () => undefined,
    audit: async () => undefined,
  });
  const facade = createExternalHostFacade(runtime);
  const control = createUsageLimitControl(() => facade);
  return {
    runtime,
    control,
    async close() {
      await runtime.close();
      processContext.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

describe('用量上限 control', () => {
  it('任务执行登记的那一份经门面与 control 读得到；没有登记答 null', async () => {
    const { runtime, control, close } = await rig();
    try {
      const resetsAt = Date.now() + 3_600_000;
      runtime.manager.options.usageLimits?.record('codex', resetsAt);
      await expect(
        control.handle(context, USAGE_LIMIT_METHOD, { engineId: 'codex' }),
      ).resolves.toMatchObject({ limit: { resetsAt } });
      await expect(
        control.handle(context, USAGE_LIMIT_METHOD, { engineId: 'claude-cli' }),
      ).resolves.toEqual({ limit: null });
      expect(control.dataScope).toBe('user');
    } finally {
      await close();
    }
  });

  it('不认识的引擎拒绝', async () => {
    const { control, close } = await rig();
    try {
      await expect(
        control.handle(context, USAGE_LIMIT_METHOD, { engineId: '示例引擎' }),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });
});
