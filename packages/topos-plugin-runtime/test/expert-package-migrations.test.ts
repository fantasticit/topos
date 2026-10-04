import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry, materializeExpertPackageManifest } from '@/index.js';

const OWNER = { id: '@topos/plugin-fixture', version: '1.0.0', generation: 1 } as const;

describe('专家包清单迁移', () => {
  it('在严格解析前按稳定顺序串行执行已注册迁移', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(OWNER, 'expert-package-migration', 'a', {
      migrate: (_source: string, text: string) => `${text}:a`,
    });
    registry.register(OWNER, 'expert-package-migration', 'b', {
      migrate: (_source: string, text: string) => `${text}:b`,
    });

    await expect(
      materializeExpertPackageManifest(registry, { source: '/tmp/expert.json', text: 'raw' }),
    ).resolves.toBe('raw:a:b');
  });

  it('拒绝返回非字符串的损坏贡献', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(OWNER, 'expert-package-migration', 'broken', {
      migrate: () => ({}) as unknown as string,
    });

    await expect(
      materializeExpertPackageManifest(registry, { source: '/tmp/expert.json', text: 'raw' }),
    ).rejects.toThrow('必须返回字符串');
  });
});
