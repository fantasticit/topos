/**
 * **工作区的 `promptDirs` 里有发行 catalog 插件贡献的提示词目录。**
 *
 * catalog 在宿主起来之前已经物化完，旧 `toposKernel` 轨那套「装配晚于工作区打开」的
 * 账（deferral / 保留标志）随旧轨一起删除（design §23.1）。
 */
import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { workspacePromptDirs } from '@/workspace-prompt-dirs.js';

import { withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

describe('工作区提示词目录', () => {
  it('catalog 贡献的目录进入工作区实际装配结果', async () => {
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/catalog-prompt', version: '1.0.0', generation: 1 };
    const catalogDir = '/fixture/catalog-prompt';
    registry.register(owner, 'prompt', 'catalog', { dir: catalogDir });

    await withHost(
      async (host) => {
        expect(workspacePromptDirs(host).map((one) => one.dir)).toContain(catalogDir);
      },
      {
        pluginCatalog: syntheticPluginCatalog([
          syntheticPluginManifest({ id: owner.id, key: 'catalog-prompt' }),
        ]),
        pluginContributions: registry,
      },
    );
  });
});
