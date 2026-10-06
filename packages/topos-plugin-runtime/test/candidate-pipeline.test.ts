import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  activateCandidates,
  createPluginContributionRegistry,
  materializePluginSlots,
  type BundledExecutablePluginCandidate,
  type InstalledPluginCandidate,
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

function candidate(dispose: () => void): BundledExecutablePluginCandidate {
  const module: ToposPluginModule = {
    activate(registrar) {
      registrar.register('control', 'status', { handle: 'status' }, dispose);
    },
  };
  return {
    manifest,
    source: 'bundled',
    packageRoot: '/plugins/bundled/fixture',
    digest: 'sha256-fixture',
    load: async () => module,
  };
}

describe('统一插件候选管线', () => {
  it('bundled 来源在主版本不兼容时不加载任何行为入口', async () => {
    const load = vi.fn(candidate(vi.fn()).load);
    const incompatible: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: { ...manifest, protocol: { major: 2, minor: 0 } },
      load,
    };

    const result = await activateCandidates([incompatible]);

    expect(result.outcomes).toEqual([
      expect.objectContaining({
        pluginId: manifest.id,
        state: 'incompatible',
        code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
      }),
    ]);
    expect(load).not.toHaveBeenCalled();
  });

  it('installed 来源先执行协议裁决且没有可执行入口', async () => {
    const incompatible: InstalledPluginCandidate = {
      manifest: { ...manifest, protocol: { major: 2, minor: 0 } },
      source: 'installed',
      packageRoot: '/plugins/installed/fixture',
      digest: 'sha256-installed-fixture',
    };

    const result = await activateCandidates([incompatible]);

    expect(result.outcomes).toEqual([
      expect.objectContaining({
        pluginId: manifest.id,
        state: 'incompatible',
        code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
      }),
    ]);
  });

  it('相同主版本的更高次版本继续激活', async () => {
    const load = vi.fn(candidate(vi.fn()).load);
    const compatible: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: { ...manifest, protocol: { major: 1, minor: 99 } },
      load,
    };

    const result = await activateCandidates([compatible]);

    expect(result.outcomes).toEqual([
      expect.objectContaining({ pluginId: manifest.id, state: 'active' }),
    ]);
    expect(load).toHaveBeenCalledTimes(1);
    await result.revoke();
  });

  it('协议不兼容裁决早于依赖图裁决', async () => {
    const load = vi.fn(candidate(vi.fn()).load);
    const incompatible: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: {
        ...manifest,
        protocol: { major: 2, minor: 0 },
        capability: {
          ...manifest.capability,
          dependencies: [{ id: '@scope/missing', range: '^1.0.0', required: true }],
        },
      },
      load,
    };

    const result = await activateCandidates([incompatible]);

    expect(result.outcomes).toEqual([
      expect.objectContaining({
        pluginId: manifest.id,
        state: 'incompatible',
        code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
      }),
    ]);
    expect(load).not.toHaveBeenCalled();
  });

  it('bundled 来源产生贡献集合并按逆序回收', async () => {
    const dispose = vi.fn();
    const result = await activateCandidates([candidate(dispose)]);

    expect(result.outcomes).toEqual([
      {
        pluginId: manifest.id,
        state: 'active',
        contributionKeys: ['control:status'],
      },
    ]);
    await result.revoke();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('单个插件入口失败不阻止无依赖插件激活', async () => {
    const healthy = candidate(vi.fn());
    const broken: PluginCandidate = {
      ...candidate(vi.fn()),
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
      ...candidate(vi.fn()),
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

  it('可选依赖缺席时消费方仍激活并报告 degraded', async () => {
    const memoryManifest: ToposPluginManifest = {
      ...manifest,
      id: '@topos/plugin-memory',
      capability: {
        ...manifest.capability,
        dependencies: [{ id: '@topos/plugin-work', range: '^0.0.1', required: false }],
      },
      declares: {
        ...manifest.declares,
        controls: [],
        consumedSlots: [{ id: '@topos/plugin-work.executors' }],
      },
    };
    const memory: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: memoryManifest,
      load: async () => ({
        activate(registrar) {
          registrar.register('consumed-slot', '@topos/plugin-work.executors', { memory: true });
        },
      }),
    };

    const result = await activateCandidates([memory]);

    expect(result.outcomes).toEqual([
      expect.objectContaining({
        pluginId: memoryManifest.id,
        state: 'degraded',
        code: 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
        contributionKeys: ['consumed-slot:@topos/plugin-work.executors'],
      }),
    ]);
    expect(result.activation(memoryManifest.id)).toBeDefined();
  });

  it('可选依赖存在时提供方先激活、消费方后激活，并物化槽贡献', async () => {
    const order: string[] = [];
    const registry = createPluginContributionRegistry();
    const slot = '@topos/plugin-work.executors';
    const workManifest: ToposPluginManifest = {
      ...manifest,
      id: '@topos/plugin-work',
      version: '0.0.1',
      declares: { ...manifest.declares, controls: [], providedSlots: [{ id: slot }] },
    };
    const memoryManifest: ToposPluginManifest = {
      ...manifest,
      id: '@topos/plugin-memory',
      capability: {
        ...manifest.capability,
        dependencies: [{ id: workManifest.id, range: '^0.0.1', required: false }],
      },
      declares: { ...manifest.declares, controls: [], consumedSlots: [{ id: slot }] },
    };
    const work: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: workManifest,
      load: async () => ({
        activate(registrar) {
          order.push('activate:work');
          registrar.register(
            'provided-slot',
            slot,
            {
              scope: 'process',
              cardinality: 'many',
            },
            () => {
              order.push('dispose:work');
            },
          );
        },
      }),
    };
    const memory: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: memoryManifest,
      load: async () => ({
        activate(registrar) {
          order.push('activate:memory');
          registrar.register('consumed-slot', slot, { memory: true }, () => {
            order.push('dispose:memory');
          });
        },
      }),
    };

    const result = await activateCandidates([memory, work], { contributionSink: registry });

    expect(order).toEqual(['activate:work', 'activate:memory']);
    expect(result.outcomes).toEqual([
      expect.objectContaining({ pluginId: memoryManifest.id, state: 'active' }),
      expect.objectContaining({ pluginId: workManifest.id, state: 'active' }),
    ]);
    expect(materializePluginSlots(registry)).toEqual([
      expect.objectContaining({
        id: slot,
        owner: expect.objectContaining({ id: workManifest.id }),
        consumers: [
          expect.objectContaining({ plugin: expect.objectContaining({ id: memoryManifest.id }) }),
        ],
      }),
    ]);
    await result.revoke();
    expect(order).toEqual(['activate:work', 'activate:memory', 'dispose:memory', 'dispose:work']);
  });

  it('通用注册表按 owner 暴露贡献，并在停用后先移除再执行插件清理', async () => {
    const observed: number[] = [];
    const registry = createPluginContributionRegistry();
    const result = await activateCandidates(
      [
        candidate(() => {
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
