import { describe, expect, it, vi } from 'vitest';
import type { AgentConfig, RunContext } from '@topos/core';
import { WORK_CONFIG_KEY, workStoreFor, type WorkStore } from '@topos/plugin-work';

import { EXTERNAL_AGENT_NAMESPACE } from '@/config.js';
import {
  createExternalAgentWorkExecutorProvider,
  externalAgentWorkExecutorProvider,
} from '@/work-executor.js';

describe('外部 Agent 工作项执行体贡献', () => {
  it('只从自身 lifecycle 取得 manager 执行体，未激活时不贡献', async () => {
    const run = {} as never;
    const executor = { start: vi.fn() };
    const provider = createExternalAgentWorkExecutorProvider((current) =>
      current === run ? ({ manager: { executor } } as never) : undefined,
    );
    const configured = provider.create({ run, config: {} });
    await configured.executors[EXTERNAL_AGENT_NAMESPACE]?.start({} as never);
    expect(executor.start).toHaveBeenCalledTimes(1);

    const absent = externalAgentWorkExecutorProvider.create({ run, config: {} });
    expect(absent.executors).toEqual({});
  });

  it('create 早于 runtime 时仍登记执行体，并在 ready 绑定规范存储与事件出口', async () => {
    const run = {
      session: { sessionId: 'owner', workspace: { workspaceId: 'workspace' } },
      signal: new AbortController().signal,
    } as unknown as RunContext;
    const executor = { start: vi.fn() };
    const releaseStore = vi.fn();
    const releaseSink = vi.fn();
    const useWorkStore = vi.fn(() => releaseStore);
    const emitWork = vi.fn(() => releaseSink);
    const state: { runtime?: unknown } = {};
    const provider = createExternalAgentWorkExecutorProvider(() => state.runtime as never);
    const handle = provider.create({ run, config: {} });
    const store = {
      async load() {
        return [];
      },
      async apply() {
        return { ok: true, items: [], changed: [] } as const;
      },
    } satisfies WorkStore;
    const config = {
      extensions: { [WORK_CONFIG_KEY]: { store } },
      events: vi.fn(),
    } as unknown as AgentConfig;

    state.runtime = { manager: { executor }, useWorkStore, emitWork };
    handle.ready?.({ tools: [] }, config);
    await handle.executors[EXTERNAL_AGENT_NAMESPACE]?.start({} as never);

    expect(executor.start).toHaveBeenCalledTimes(1);
    expect(useWorkStore).toHaveBeenCalledWith('workspace', 'owner', workStoreFor(run, config));
    expect(emitWork).toHaveBeenCalledWith('owner', 'workspace', config.events);
    await handle.dispose();
    await handle.dispose();
    expect(releaseSink).toHaveBeenCalledTimes(1);
    expect(releaseStore).toHaveBeenCalledTimes(1);
  });

  it('required Work 配置缺失时就绪失败，不得静默落回插件自建存储', () => {
    const run = {
      session: { sessionId: 'owner', workspace: { workspaceId: 'workspace' } },
      signal: new AbortController().signal,
    } as unknown as RunContext;
    const useWorkStore = vi.fn();
    const provider = createExternalAgentWorkExecutorProvider(
      () => ({ manager: { executor: { start: vi.fn() } }, useWorkStore }) as never,
    );
    const handle = provider.create({ run, config: {} });

    expect(() => handle.ready?.({ tools: [] }, {} as AgentConfig)).toThrow();
    expect(useWorkStore).not.toHaveBeenCalled();
  });
});
