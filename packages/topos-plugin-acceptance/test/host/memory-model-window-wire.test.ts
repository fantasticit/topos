import { openSessionLog, type ModelStreamChunk, type ModelTransport } from '@topos/core';
import {
  createPluginContributionRegistry,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';
import { pluginEventType } from '@topos/plugin-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, SAMPLE_PROFILE, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const MEMORY_CONTEXT_EVENT = pluginEventType('@topos/plugin-memory', 'context');
const WORKSPACE_ID = 'w1';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-context', '@topos/plugin-memory', '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function transport(): ModelTransport {
  return {
    id: 'memory-model-window-wire',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'memory-model-window' };
      yield { type: 'text_delta', text: '完成' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function withoutMemoryRun(
  owner: PluginContributionRegistry,
): Promise<PluginContributionRegistry> {
  const filtered = createPluginContributionRegistry();
  const plugins = owner.activePlugins();
  for (const plugin of plugins) {
    filtered.beginActivation(plugin, owner.manifestOf(plugin));
  }
  for (const contribution of owner.list()) {
    if (contribution.plugin.id === '@topos/plugin-memory' && contribution.kind === 'run') {
      continue;
    }
    filtered.register(
      contribution.plugin,
      contribution.kind,
      contribution.id,
      contribution.value,
      contribution.declaration,
    );
  }
  for (const plugin of plugins) {
    await filtered.completeActivation(plugin);
  }
  return filtered;
}

function waitForIdle(
  host: ToposHost,
  sessionId: string,
): {
  readonly completion: Promise<void>;
  stop(): void;
} {
  let running = false;
  let resolveCompletion!: () => void;
  let rejectCompletion!: (error: unknown) => void;
  const completion = new Promise<void>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  const listener = (envelope: AgentEnvelope): void => {
    if (envelope.type !== 'status' || envelope.sessionId !== sessionId) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      resolveCompletion();
    } else if (running && envelope.phase === 'error') {
      rejectCompletion(new Error('Memory 模型窗口纵切运行失败。'));
    }
  };
  const release = host.onEnvelope(listener);
  host.attach(listener, sessionId);
  return { completion, stop: release };
}

async function limitTokensOf(host: ToposHost, sessionId: string): Promise<number | undefined> {
  const workspace = await host.workspaceOf(WORKSPACE_ID);
  const records = await openSessionLog({ store: workspace.events, sessionId }).records();
  const event = records
    .slice()
    .reverse()
    .find(
      (record) =>
        record.value.type === 'extension' && record.value.extType === MEMORY_CONTEXT_EVENT,
    )?.value;
  if (event?.type !== 'extension' || event.extType !== MEMORY_CONTEXT_EVENT) {
    return undefined;
  }
  const budget = event.payload.budget;
  if (
    typeof budget !== 'object' ||
    budget === null ||
    !('limitTokens' in budget) ||
    typeof budget.limitTokens !== 'number'
  ) {
    throw new Error('Memory 上下文事件没有合法的预算上限。');
  }
  return budget.limitTokens;
}

async function runWithContextWindow(
  contextWindow: number | undefined,
  contributions: PluginContributionRegistry = plugins.host.registry,
): Promise<number | undefined> {
  const sessionId = contextWindow === undefined ? 'memory-window-unknown' : 'memory-window-known';
  let limitTokens: number | undefined;
  await platformWithHost(
    async (host) => {
      await host.upsertModel(
        contextWindow === undefined ? SAMPLE_PROFILE : { ...SAMPLE_PROFILE, contextWindow },
        'secret-key',
      );
      await host.selectModel(SAMPLE_PROFILE.id);
      await openWorkspace(host);
      await host.createSession(sessionId, WORKSPACE_ID);
      const idle = waitForIdle(host, sessionId);
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('等待 Memory 模型窗口纵切收场超时。')), 10_000);
      });
      try {
        await Promise.race([
          Promise.all([host.submit(sessionId, '读取相关记忆', 'workspace-write'), idle.completion]),
          timedOut,
        ]);
      } finally {
        clearTimeout(timeout);
        idle.stop();
      }
      limitTokens = await limitTokensOf(host, sessionId);
    },
    {
      transport: transport(),
      pluginCatalog: plugins.host.catalog,
      pluginContributions: contributions,
    },
  );
  return limitTokens;
}

describe('Memory 模型窗口经真实桌面宿主目录接线', () => {
  it('20K 模型窗口把持久 Memory 预算缩放为 1000', async () => {
    expect(await runWithContextWindow(20_000)).toBe(1_000);
  });

  it('未知模型窗口使用 Memory 自身的 1024 缺省，不误吃 Context 的 1M 假定值', async () => {
    expect(await runWithContextWindow(undefined)).toBe(1_024);
  });

  it('Memory owner 的 run contribution 缺席时，Host 不得静态复活 20K 窗口', async () => {
    expect(
      await runWithContextWindow(20_000, await withoutMemoryRun(plugins.host.registry)),
    ).toBeUndefined();
  });
});
