import { describe, expect, it } from 'vitest';

import { runContribution } from '@topos/plugin-node-api';

import { createPluginContributionRegistry, materializePluginRunPlatformNeeds } from '@/index';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 } as const;
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 } as const;
const third = { id: '@fixture/third', version: '1.0.0', generation: 1 } as const;
const fourth = { id: '@fixture/fourth', version: '1.0.0', generation: 1 } as const;

describe('运行贡献的平台资源需求', () => {
  it('分别汇总派生根需求与最终启用 owner 声明的相对落点，并去重', () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      first,
      'run',
      'first',
      runContribution({
        platformNeeds: {
          delegatedWritableRoots: true,
          delegatedWritableRootDirnames: ['out', 'drafts', 'out'],
        },
        materialize: () => ({}),
      }),
    );
    registry.register(
      second,
      'run',
      'second',
      runContribution({
        platformNeeds: { delegatedWritableRoots: true },
        materialize: () => ({}),
      }),
    );
    registry.register(
      third,
      'run',
      'third',
      runContribution({
        platformNeeds: { delegatedWritableRootDirnames: ['out'] },
        materialize: () => ({}),
      }),
    );
    registry.register(fourth, 'run', 'fourth', runContribution({ materialize: () => ({}) }));

    expect(materializePluginRunPlatformNeeds(registry, new Set([first.id]))).toEqual({
      required: true,
      landingDirnames: ['out', 'drafts'],
    });
    expect(materializePluginRunPlatformNeeds(registry, new Set([second.id]))).toEqual({
      required: true,
      landingDirnames: [],
    });
    expect(materializePluginRunPlatformNeeds(registry, new Set([third.id]))).toEqual({
      required: false,
      landingDirnames: ['out'],
    });
    expect(materializePluginRunPlatformNeeds(registry, new Set([fourth.id]))).toEqual({
      required: false,
      landingDirnames: [],
    });
    expect(materializePluginRunPlatformNeeds(registry, new Set())).toEqual({
      required: false,
      landingDirnames: [],
    });
  });

  it.each(['/tmp/out', '../out', 'drafts/../out', 'drafts//nested', 'drafts/', '', 'C:\\out'])(
    '拒绝不安全的相对落点 %j',
    (dirname) => {
      const registry = createPluginContributionRegistry();
      registry.register(
        first,
        'run',
        'first',
        runContribution({
          platformNeeds: { delegatedWritableRootDirnames: [dirname] },
          materialize: () => ({}),
        }),
      );

      expect(() => materializePluginRunPlatformNeeds(registry, new Set([first.id]))).toThrow(
        /PLUGIN_RUN_INVALID_DELEGATED_WRITABLE_ROOT/u,
      );
    },
  );

  it('不解析已禁用 owner 的恶意落点', () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      first,
      'run',
      'first',
      runContribution({
        platformNeeds: { delegatedWritableRootDirnames: ['../escape'] },
        materialize: () => ({}),
      }),
    );

    expect(materializePluginRunPlatformNeeds(registry, new Set())).toEqual({
      required: false,
      landingDirnames: [],
    });
  });
});
