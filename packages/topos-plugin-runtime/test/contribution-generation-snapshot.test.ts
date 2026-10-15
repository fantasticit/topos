import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry } from '@/contribution-registry.js';
import { capturePluginContributionGenerationSnapshot } from '@/contribution-generation-snapshot.js';

const FIRST = { id: '@fixture/roster', version: '1.0.0', generation: 1 } as const;
const SECOND = { id: '@fixture/roster', version: '1.0.0', generation: 2 } as const;

describe('插件贡献 generation 快照', () => {
  it('捕获后 owner 进入 draining 时立即拒绝', async () => {
    const registry = createPluginContributionRegistry();
    registry.beginActivation(FIRST);
    const revoke = registry.register(FIRST, 'run', 'fixture', {});
    await registry.completeActivation(FIRST);
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([FIRST.id]));

    const draining = registry.drain(FIRST);

    expect(registry.generationState(FIRST)).toBe('draining');
    expect(() => snapshot.assertCurrent()).toThrow(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    await draining;
    revoke();
    expect(registry.generationState(FIRST)).toBe('disabled');
  });

  it('物化后同 owner 换代时稳定拒绝而不是接上新 generation', async () => {
    const registry = createPluginContributionRegistry();
    registry.beginActivation(FIRST);
    registry.register(FIRST, 'run', 'fixture', {});
    await registry.completeActivation(FIRST);
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([FIRST.id]));

    registry.beginActivation(SECOND);
    registry.register(SECOND, 'run', 'fixture', {});
    await registry.completeActivation(SECOND);

    expect(() => snapshot.assertCurrent()).toThrow(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
  });

  it('不相关且未启用的 owner 换代不污染本轮快照', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(FIRST, 'run', 'fixture', {});
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([FIRST.id]));
    registry.register(
      { id: '@fixture/other', version: '1.0.0', generation: 1 },
      'run',
      'other',
      {},
    );

    expect(() => snapshot.assertCurrent()).not.toThrow();
  });

  it('捕获的 registry view 固定记录身份，不读取后注册的贡献', () => {
    const registry = createPluginContributionRegistry();
    const original = {};
    registry.register(FIRST, 'run', 'fixture', original);
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([FIRST.id]));
    registry.register(FIRST, 'run', 'late', {});

    expect(snapshot.registry?.list('run').map((record) => record.value)).toEqual([original]);
    expect(() => snapshot.assertCurrent()).toThrow(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
  });

  it('同一 owner 同时存在多个 active generation 时拒绝歧义快照', () => {
    const registry = createPluginContributionRegistry();
    registry.register(FIRST, 'run', 'first', {});
    registry.register(SECOND, 'run', 'second', {});

    expect(() =>
      capturePluginContributionGenerationSnapshot(registry, new Set([FIRST.id])),
    ).toThrow(expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }));
  });

  it('静态兼容入口 generation 0 不与正式运行 generation 构成歧义', () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: FIRST.id, version: FIRST.version, generation: 0 },
      'expert-package-migration',
      'legacy',
      {},
    );
    registry.register(FIRST, 'run', 'fixture', {});

    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([FIRST.id]));

    expect(snapshot.plugins).toEqual([FIRST]);
    expect(snapshot.registry?.list().map((record) => record.id)).toEqual(['fixture']);
    expect(() => snapshot.assertCurrent()).not.toThrow();
  });
});
