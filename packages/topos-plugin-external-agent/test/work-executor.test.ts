import { describe, expect, it, vi } from 'vitest';
import type { AgentConfig, RunContext } from '@topos/core';
import { WORK_CONFIG_KEY, workStoreFor, type WorkStore } from '@topos/plugin-work';

import { EXTERNAL_AGENT_NAMESPACE } from '@/config.js';
import {
  createExternalAgentWorkExecutorProvider,
  externalAgentWorkExecutorProvider,
} from '@/work-executor.js';

describe('外部 Agent 工作项执行体贡献', () => {
  it('只从自身 lifecycle 取得 manager 执行体，未激活时不贡献', () => {
    const run = {} as never;
    const executor = { start: vi.fn() };
    const provider = createExternalAgentWorkExecutorProvider((current) =>
      current === run ? ({ manager: { executor } } as never) : undefined,
    );
    const configured = provider.create({ run, config: {} });
    expect(configured.executors).toEqual({ [EXTERNAL_AGENT_NAMESPACE]: executor });

    const absent = externalAgentWorkExecutorProvider.create({ run, config: {} });
    expect(absent.executors).toEqual({});
  });

  it('就绪时租用最终配置的规范工作项存储，释放句柄时精确归还且幂等', async () => {
    const run = {
      session: { sessionId: 'owner', workspace: { workspaceId: 'workspace' } },
      signal: new AbortController().signal,
    } as unknown as RunContext;
    const executor = { start: vi.fn() };
    const release = vi.fn();
    const useWorkStore = vi.fn(() => release);
    const provider = createExternalAgentWorkExecutorProvider(
      () => ({ manager: { executor }, useWorkStore }) as never,
    );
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
    } as unknown as AgentConfig;

    handle.ready?.({ tools: [] }, config);

    expect(useWorkStore).toHaveBeenCalledWith('workspace', 'owner', workStoreFor(run, config));
    await handle.dispose();
    await handle.dispose();
    expect(release).toHaveBeenCalledTimes(1);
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
