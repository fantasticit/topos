import type { ExpertSource, LoadedExpertPackage } from '@topos/core';
import { expertPackageProjectionContribution } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
  materializePluginExpertGeneration,
} from '@/index.js';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };

function source(entries: Readonly<Record<string, string>>): ExpertSource {
  return Object.freeze({
    async list() {
      return Object.keys(entries);
    },
    async load(name: string) {
      return entries[name] ?? null;
    },
  });
}

const expertPackage = {
  manifest: { id: 'package-one' },
} as LoadedExpertPackage;

describe('专家 generation 投影', () => {
  it('空 snapshot 返回专家与专家包投影的真空闭集', async () => {
    const projection = materializePluginExpertGeneration(
      capturePluginContributionGenerationSnapshot(undefined),
    );

    await expect(projection.experts.list()).resolves.toEqual([]);
    await expect(projection.experts.load('missing')).resolves.toBeNull();
    await expect(projection.projectExpertPackage(expertPackage)).resolves.toEqual({});
    expect(Object.keys(projection).sort()).toEqual(['experts', 'projectExpertPackage']);
  });

  it('同一 frozen snapshot 同代生成 experts 与 expert-package 字段', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'expert', 'first', source({ reviewer: 'generation-one' }));
    registry.register(
      first,
      'expert-package-projection',
      'package-fields',
      expertPackageProjectionContribution({
        project: ({ manifest }) => ({ sourceOwner: `${first.id}:${manifest.id}` }),
      }),
    );
    const snapshot = capturePluginContributionGenerationSnapshot(registry);
    const captured = materializePluginExpertGeneration(snapshot);
    await expect(captured.experts.list()).resolves.toEqual(['reviewer']);
    await expect(captured.projectExpertPackage(expertPackage)).resolves.toEqual({
      sourceOwner: `${first.id}:${expertPackage.manifest.id}`,
    });
    await registry.drain(first);
    const next = { ...first, generation: 2 };
    registry.register(next, 'expert', 'next', source({ replacement: 'generation-two' }));
    registry.register(
      next,
      'expert-package-projection',
      'package-fields',
      expertPackageProjectionContribution({ project: () => ({ replacement: true }) }),
    );

    await expect(captured.experts.list()).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    await expect(captured.projectExpertPackage(expertPackage)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    const current = materializePluginExpertGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );
    await expect(current.experts.list()).resolves.toEqual(['replacement']);
    await expect(current.projectExpertPackage(expertPackage)).resolves.toEqual({
      replacement: true,
    });
  });

  it('专家 source 调用前后都校验 owner generation', async () => {
    const registry = createPluginContributionRegistry();
    let finish!: (names: readonly string[]) => void;
    const list = vi.fn(() => new Promise<readonly string[]>((resolve) => (finish = resolve)));
    const load = vi.fn(async () => null);
    registry.register(first, 'expert', 'source', { list, load });
    const experts = materializePluginExpertGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).experts;
    const pending = experts.list();
    await registry.drain(first);
    finish(['reviewer']);

    await expect(pending).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    await expect(experts.load('reviewer')).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(list).toHaveBeenCalledOnce();
    expect(load).not.toHaveBeenCalled();
  });

  it('专家包 projector 调用前后都校验 owner generation', async () => {
    const registry = createPluginContributionRegistry();
    let finish!: (value: Readonly<Record<string, unknown>>) => void;
    const project = vi.fn(
      () => new Promise<Readonly<Record<string, unknown>>>((resolve) => (finish = resolve)),
    );
    registry.register(
      first,
      'expert-package-projection',
      'fields',
      expertPackageProjectionContribution({ project }),
    );
    const projection = materializePluginExpertGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );
    const pending = projection.projectExpertPackage(expertPackage);
    await registry.drain(first);
    finish({ owner: first.id });

    await expect(pending).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    const rejected = projection.projectExpertPackage(expertPackage);
    expect(project).toHaveBeenCalledOnce();
    await expect(rejected).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(project).toHaveBeenCalledOnce();
  });

  it('两个 owner 的同名专家确定性 fail closed', async () => {
    for (const owners of [
      [first, second],
      [second, first],
    ]) {
      const registry = createPluginContributionRegistry();
      for (const owner of owners) {
        registry.register(owner, 'expert', 'source', source({ reviewer: owner.id }));
      }
      const experts = materializePluginExpertGeneration(
        capturePluginContributionGenerationSnapshot(registry),
      ).experts;

      await expect(experts.list()).rejects.toThrow(`reviewer：${first.id} 与 ${second.id}`);
      await expect(experts.load('reviewer')).rejects.toThrow(
        `reviewer：${first.id} 与 ${second.id}`,
      );
    }
  });

  it('专家包字段冲突确定性 fail closed 且基础字段不可覆盖', async () => {
    for (const owners of [
      [first, second],
      [second, first],
    ]) {
      const registry = createPluginContributionRegistry();
      for (const owner of owners) {
        registry.register(
          owner,
          'expert-package-projection',
          'fields',
          expertPackageProjectionContribution({ project: () => ({ shared: owner.id }) }),
        );
      }
      const projection = materializePluginExpertGeneration(
        capturePluginContributionGenerationSnapshot(registry),
      );

      await expect(projection.projectExpertPackage(expertPackage)).rejects.toThrow(
        `shared 同时由 ${first.id} 与 ${second.id} 提供`,
      );
    }

    const registry = createPluginContributionRegistry();
    registry.register(
      first,
      'expert-package-projection',
      'fields',
      expertPackageProjectionContribution({ project: () => ({ id: 'hijacked' }) }),
    );
    await expect(
      materializePluginExpertGeneration(
        capturePluginContributionGenerationSnapshot(registry),
      ).projectExpertPackage(expertPackage, { id: 'package-one' }),
    ).rejects.toThrow('id 同时由 platform');
  });

  it('专家与专家包字段按稳定名称顺序输出', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(second, 'expert', 'z', source({ zebra: 'z', alpha: 'a' }));
    registry.register(first, 'expert', 'a', source({ middle: 'm' }));
    registry.register(
      second,
      'expert-package-projection',
      'z',
      expertPackageProjectionContribution({ project: () => ({ zebra: true }) }),
    );
    registry.register(
      first,
      'expert-package-projection',
      'a',
      expertPackageProjectionContribution({ project: () => ({ alpha: true }) }),
    );
    const projection = materializePluginExpertGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );

    await expect(projection.experts.list()).resolves.toEqual(['alpha', 'middle', 'zebra']);
    await expect(projection.projectExpertPackage(expertPackage)).resolves.toEqual({
      alpha: true,
      zebra: true,
    });
  });
});
