import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  activateCandidates,
  createPluginContributionRegistry,
  type PluginCandidate,
} from '@/index.js';

const manifest: ToposPluginManifest = {
  id: '@scope/fixture-plugin',
  version: '1.0.0',
  protocol: { major: 1, minor: 0 },
  runtime: { entry: 'dist/plugin.js' },
  capability: {
    key: 'candidate-fixture',
    title: '夹具插件',
    description: '验证统一候选激活管线。',
    defaultEnabled: true,
    dependencies: [],
    requires: [],
    modelSlots: [],
  },
  declares: {
    tools: [],
    prompts: [],
    controls: ['status'],
    surfaces: [],
    appActions: [],
    events: [],
    interceptors: [],
    backgroundServices: [],
    providedSlots: [],
    consumedSlots: [],
  },
};

function candidate(source: PluginCandidate['source'], dispose: () => void): PluginCandidate {
  const module: ToposPluginModule = {
    activate(registrar) {
      registrar.register('control', 'status', { handle: 'status' }, dispose);
    },
  };
  return {
    manifest,
    source,
    packageRoot: `/plugins/${source}/fixture`,
    digest: 'sha256-fixture',
    load: async () => module,
  };
}

describe('统一插件候选管线', () => {
  it.each(['bundled', 'installed'] as const)(
    '%s 来源产生同一贡献集合与回收行为',
    async (source) => {
      const dispose = vi.fn();
      const result = await activateCandidates([candidate(source, dispose)]);

      expect(result.outcomes).toEqual([
        {
          pluginId: manifest.id,
          state: 'active',
          contributionKeys: ['control:status'],
        },
      ]);
      await result.revoke();
      expect(dispose).toHaveBeenCalledTimes(1);
    },
  );

  it('单个插件入口失败不阻止无依赖插件激活', async () => {
    const healthy = candidate('bundled', vi.fn());
    const broken: PluginCandidate = {
      ...candidate('bundled', vi.fn()),
      manifest: { ...manifest, id: '@scope/broken-plugin' },
      load: async () => {
        throw new Error('入口损坏');
      },
    };

    const result = await activateCandidates([broken, healthy]);

    expect(result.outcomes).toEqual([
      {
        pluginId: '@scope/broken-plugin',
        state: 'failed',
        code: 'PLUGIN_LOAD_FAILED',
        reason: '入口损坏',
        contributionKeys: [],
      },
      {
        pluginId: '@scope/fixture-plugin',
        state: 'active',
        contributionKeys: ['control:status'],
      },
    ]);
  });

  it('声明未全部注册时报告 degraded 和精确缺项', async () => {
    const partialManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        prompts: [{ id: 'missing-prompt' }],
      },
    };
    const partial: PluginCandidate = {
      ...candidate('bundled', vi.fn()),
      manifest: partialManifest,
    };

    const result = await activateCandidates([partial]);

    expect(result.outcomes).toEqual([
      {
        pluginId: manifest.id,
        state: 'degraded',
        code: 'PLUGIN_DECLARATION_MISSING',
        reason: '插件声明的贡献未注册：prompt:missing-prompt。',
        contributionKeys: ['control:status'],
        missingDeclarations: ['prompt:missing-prompt'],
      },
    ]);
  });

  it('通用注册表按 owner 暴露贡献，并在停用后先移除再执行插件清理', async () => {
    const observed: number[] = [];
    const registry = createPluginContributionRegistry();
    const result = await activateCandidates(
      [
        candidate('bundled', () => {
          observed.push(registry.list().length);
        }),
      ],
      { contributionSink: registry },
    );

    expect(registry.list('control')).toEqual([
      expect.objectContaining({
        plugin: expect.objectContaining({ id: manifest.id }),
        kind: 'control',
        id: 'status',
        value: { handle: 'status' },
      }),
    ]);

    await result.revoke();

    expect(registry.list()).toEqual([]);
    expect(observed).toEqual([0]);
  });
});
