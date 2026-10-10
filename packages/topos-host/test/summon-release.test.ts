/**
 * **召唤提供方不在运行时，平台统一取消它名下的召唤**（C8-6）。合成提供方 + 合成代管方，不点名
 * 任何真实插件。判据：代管方被收回、召唤落「不带」、下一句交主模型——以及宿主正常收场（进程
 * 退出）时一样都不发生。
 */
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import {
  sessionInputContribution,
  summonProviderContribution,
  type PluginIdentity,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import type { ToposHost } from '@/host.js';
import { readSessionSummon, writeSessionSummon } from '@/session-summon.js';
import { recordSummon } from '@/summon-log.js';
import { settledSummonSweeps, sweepOrphanedSummons } from '@/summon-release.js';

import { summonProviderFixtureEntry, TEST_PLUGIN_CATALOG } from './capability-fixture.js';
import { openWorkspace, provisionModel, withHost } from './support.js';

const PROVIDER: PluginIdentity = { id: '@fixture/roster', version: '1.0.0', generation: 1 };
const DELEGATE: PluginIdentity = { id: '@fixture/delegate', version: '1.0.0', generation: 1 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'summon-release',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

interface Rig {
  readonly host: ToposHost;
  readonly registry: ReturnType<typeof createPluginContributionRegistry>;
  readonly release: ReturnType<typeof vi.fn>;
  readonly transport: ReturnType<typeof recordingTransport>;
  summoned(): Promise<unknown>;
}

async function withSummoned(run: (rig: Rig) => Promise<void>): Promise<void> {
  const registry = createPluginContributionRegistry();
  registry.register(
    PROVIDER,
    'summon-provider',
    'main',
    summonProviderContribution({
      list: () => [{ id: 'reviewer', shape: 'agent', lead: 'reviewer' }],
      resolve: () => ({}),
    }),
  );
  const release = vi.fn(async () => undefined);
  registry.register(
    DELEGATE,
    'session-input',
    'main',
    sessionInputContribution({ claim: async () => ({ kind: 'unclaimed' }), release }),
  );
  const transport = recordingTransport();
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      const workspace = await host.workspaceOf('w1');
      await writeSessionSummon(workspace, 's1', { provider: PROVIDER.id, id: 'reviewer' }, [
        DELEGATE.id,
      ]);
      // 召唤改选照例留一条痕：会话在盘上因此有日志（宿主重启后列得出来）。
      await recordSummon(workspace, 's1', { provider: PROVIDER.id, id: 'reviewer' });
      await run({
        host,
        registry,
        release,
        transport,
        summoned: () => readSessionSummon(workspace, 's1'),
      });
    },
    {
      pluginContributions: registry,
      transport,
      pluginCatalog: [
        ...TEST_PLUGIN_CATALOG,
        summonProviderFixtureEntry(PROVIDER.id),
        // 代管方也在目录里：平台只收回在运行的代管方。
        summonProviderFixtureEntry(DELEGATE.id, '合成代管方'),
      ],
    },
  );
}

async function poll(read: () => Promise<boolean> | boolean): Promise<void> {
  await expect.poll(read, { timeout: 5000 }).toBe(true);
}

describe('召唤提供方不在运行：平台取消召唤并收回代管方', () => {
  it('提供方加载失败（仍在启用之列、但不在运行）：下一次提交前取消，下一句交主模型', async () => {
    await withSummoned(async (rig) => {
      rig.registry.failActivation(PROVIDER, 'failed');

      await rig.host.submit('s1', '继续', 'read-only');

      expect(rig.release).toHaveBeenCalledWith({
        session: { sessionId: 's1', workspaceId: 'w1' },
        reason: 'summon-cancelled',
      });
      expect(await rig.summoned()).toBeUndefined();
      await poll(() => rig.transport.requests.length === 1);
    });
  });

  it('提供方加载失败：宿主启动后的盘上扫描不等提交就取消', async () => {
    await withSummoned(async (rig) => {
      rig.registry.failActivation(PROVIDER, 'failed');

      sweepOrphanedSummons(rig.host);
      await settledSummonSweeps(rig.host);

      expect(rig.release).toHaveBeenCalledTimes(1);
      expect(await rig.summoned()).toBeUndefined();
    });
  });

  it('提供方那一代排空（停用、撤销）：在内存的会话当场取消，不等提交', async () => {
    await withSummoned(async (rig) => {
      await rig.registry.drain(PROVIDER);
      await settledSummonSweeps(rig.host);

      expect(rig.release).toHaveBeenCalledTimes(1);
      expect(await rig.summoned()).toBeUndefined();
    });
  });

  it('宿主正常收场（进程退出）时的排空不算插件失败：召唤原样留着，代管方不被收回', async () => {
    await withSummoned(async (rig) => {
      await rig.host.closePluginBackgroundServices();
      await rig.registry.drain(PROVIDER);
      await settledSummonSweeps(rig.host);

      expect(rig.release).not.toHaveBeenCalled();
      expect(await rig.summoned()).toEqual({ provider: PROVIDER.id, id: 'reviewer' });
    });
  });

  it('提供方在运行时什么都不动', async () => {
    await withSummoned(async (rig) => {
      sweepOrphanedSummons(rig.host);
      await settledSummonSweeps(rig.host);

      expect(rig.release).not.toHaveBeenCalled();
      expect(await rig.summoned()).toEqual({ provider: PROVIDER.id, id: 'reviewer' });
    });
  });
});
