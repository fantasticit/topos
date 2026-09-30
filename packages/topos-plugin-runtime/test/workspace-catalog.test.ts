import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  generateWorkspaceBundledPluginCatalog,
  loadBundledPluginCandidates,
  stageWorkspaceBundledPluginCatalog,
} from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

async function plugin(root: string, directory: string, name: string): Promise<void> {
  const packageRoot = path.join(root, 'packages', directory);
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    'export const activate = () => undefined;\n',
  );
  await writeFile(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: name,
          title: name,
          description: name,
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}

describe('workspace bundled catalog', () => {
  it('只按发行策略选包并输出与机器路径无关的确定目录', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-workspace-catalog-'));
    roots.push(root);
    await plugin(root, 'selected', '@fixture/selected');
    await plugin(root, 'ignored', '@fixture/ignored');
    await mkdir(path.join(root, 'packages', 'selected', 'node_modules'));
    await symlink(
      path.join(root, 'packages', 'ignored'),
      path.join(root, 'packages', 'selected', 'node_modules', 'ignored'),
    );
    const policy = JSON.stringify({
      version: 1,
      profiles: {
        cli: {
          plugins: [
            {
              package: '@fixture/selected',
              trusted: true,
              removable: false,
              nativeCapabilities: [],
            },
          ],
        },
      },
    });

    const first = await generateWorkspaceBundledPluginCatalog(root, policy, 'cli');
    const second = await generateWorkspaceBundledPluginCatalog(root, policy, 'cli');

    expect(first).toEqual(second);
    expect(first.entries).toHaveLength(1);
    expect(first.entries[0]).toMatchObject({
      manifest: { id: '@fixture/selected' },
      packageRoot: 'packages/selected',
    });
    expect(JSON.stringify(first)).not.toContain(root);
  });

  it('复制到独立 catalog 根后，摘要可由严格 loader 复验', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-workspace-stage-'));
    const catalogRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-plugin-catalog-'));
    roots.push(root, catalogRoot);
    await plugin(root, 'selected', '@fixture/selected');
    await mkdir(path.join(root, 'packages', 'selected', 'node_modules'));
    await symlink(
      path.join(root, 'packages', 'selected', 'dist'),
      path.join(root, 'packages', 'selected', 'node_modules', 'ignored'),
    );
    const policy = JSON.stringify({
      version: 1,
      profiles: {
        desktop: {
          plugins: [
            {
              package: '@fixture/selected',
              trusted: true,
              removable: false,
              nativeCapabilities: [],
            },
          ],
        },
      },
    });

    const catalog = await stageWorkspaceBundledPluginCatalog(root, policy, 'desktop', catalogRoot);
    const loaded = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: async () => ({ activate: () => undefined }),
    });

    expect(loaded.rejected).toEqual([]);
    expect(loaded.candidates).toHaveLength(1);
    expect(catalog.entries[0]?.packageRoot).toMatch(/^packages\/p_[A-Za-z0-9_-]+\/[a-f0-9]{64}$/u);
  });
});
