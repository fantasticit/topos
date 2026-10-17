import type { ToposPluginManifest } from '@topos/plugin-contract';
import { controlContribution, type ToposPluginModule } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  activateCandidates,
  createPluginContributionRegistry,
  materializePluginSlots,
  type BundledExecutablePluginCandidate,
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

const STATUS_CONTROL = controlContribution(['status'], async () => 'status');

function candidate(dispose: () => void): BundledExecutablePluginCandidate {
  const module: ToposPluginModule = {
    activate(registrar) {
      registrar.register('control', 'status', STATUS_CONTROL, dispose);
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

  it('可选依赖缺席时消费方仍是 active，并留下可诊断的说明', async () => {
    const notesManifest: ToposPluginManifest = {
      ...manifest,
      id: '@fixture/plugin-notes',
      capability: {
        ...manifest.capability,
        dependencies: [{ id: '@fixture/plugin-tracker', range: '^0.0.1', required: false }],
      },
      declares: {
        ...manifest.declares,
        controls: [],
        consumedSlots: [{ id: '@fixture/plugin-tracker.executors' }],
      },
    };
    const notes: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: notesManifest,
      load: async () => ({
        activate(registrar) {
          registrar.register('consumed-slot', '@fixture/plugin-tracker.executors', { notes: true });
        },
      }),
    };

    const result = await activateCandidates([notes]);

    expect(result.outcomes).toEqual([
      expect.objectContaining({
        pluginId: notesManifest.id,
        state: 'active',
        code: 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
        reason: expect.stringContaining('@fixture/plugin-tracker'),
        contributionKeys: ['consumed-slot:@fixture/plugin-tracker.executors'],
      }),
    ]);
    expect(result.activation(notesManifest.id)).toBeDefined();
  });

  it('必需依赖缺席时消费方不激活（与可选依赖缺席区分）', async () => {
    const consumer: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: {
        ...manifest,
        id: '@fixture/plugin-needs-tracker',
        capability: {
          ...manifest.capability,
          dependencies: [{ id: '@fixture/plugin-tracker', range: '^0.0.1', required: true }],
        },
      },
    };

    const result = await activateCandidates([consumer]);

    expect(result.outcomes).toEqual([
      expect.objectContaining({
        pluginId: '@fixture/plugin-needs-tracker',
        state: 'unavailable',
        code: 'PLUGIN_DEPENDENCY_MISSING',
      }),
    ]);
    expect(result.activation('@fixture/plugin-needs-tracker')).toBeUndefined();
  });

  it('可选依赖存在时提供方先激活、消费方后激活，并物化槽贡献', async () => {
    const order: string[] = [];
    const registry = createPluginContributionRegistry();
    const slot = '@fixture/plugin-tracker.executors';
    const trackerManifest: ToposPluginManifest = {
      ...manifest,
      id: '@fixture/plugin-tracker',
      version: '0.0.1',
      declares: { ...manifest.declares, controls: [], providedSlots: [{ id: slot }] },
    };
    const notesManifest: ToposPluginManifest = {
      ...manifest,
      id: '@fixture/plugin-notes',
      capability: {
        ...manifest.capability,
        dependencies: [{ id: trackerManifest.id, range: '^0.0.1', required: false }],
      },
      declares: { ...manifest.declares, controls: [], consumedSlots: [{ id: slot }] },
    };
    const tracker: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: trackerManifest,
      load: async () => ({
        activate(registrar) {
          order.push('activate:tracker');
          registrar.register(
            'provided-slot',
            slot,
            {
              scope: 'process',
              cardinality: 'many',
            },
            () => {
              order.push('dispose:tracker');
            },
          );
        },
      }),
    };
    const notes: PluginCandidate = {
      ...candidate(vi.fn()),
      manifest: notesManifest,
      load: async () => ({
        activate(registrar) {
          order.push('activate:notes');
          registrar.register('consumed-slot', slot, { notes: true }, () => {
            order.push('dispose:notes');
          });
        },
      }),
    };

    const result = await activateCandidates([notes, tracker], { contributionSink: registry });

    expect(order).toEqual(['activate:tracker', 'activate:notes']);
    expect(result.outcomes).toEqual([
      expect.objectContaining({ pluginId: notesManifest.id, state: 'active' }),
      expect.objectContaining({ pluginId: trackerManifest.id, state: 'active' }),
    ]);
    expect(materializePluginSlots(registry)).toEqual([
      expect.objectContaining({
        id: slot,
        owner: expect.objectContaining({ id: trackerManifest.id }),
        consumers: [
          expect.objectContaining({ plugin: expect.objectContaining({ id: notesManifest.id }) }),
        ],
      }),
    ]);
    await result.revoke();
    expect(order).toEqual([
      'activate:tracker',
      'activate:notes',
      'dispose:notes',
      'dispose:tracker',
    ]);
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
        value: STATUS_CONTROL,
      }),
    ]);

    await result.revoke();

    expect(registry.list()).toEqual([]);
    expect(observed).toEqual([0]);
  });
});
