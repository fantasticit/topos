import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type BundledPluginCatalog,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

export interface OfficialPluginRuntimeFixture {
  readonly host: PluginRuntimeHost;
  dispose(): Promise<void>;
}

export interface OfficialPluginCatalogFixture {
  /** 铺好的发行目录根。 */
  readonly root: string;
  readonly catalog: BundledPluginCatalog;
  dispose(): Promise<void>;
}

/** 按发行策略只铺目录、不启动运行时；测试宿主不维护第二份内置插件清单。 */
export async function stageOfficialPluginCatalog(
  packages: ReadonlySet<string>,
): Promise<OfficialPluginCatalogFixture> {
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-host-plugin-catalog-'));
  const distributionPolicy = JSON.parse(
    await readFile(path.join(workspaceRoot, 'distribution/topos-plugin-bundles.json'), 'utf8'),
  ) as {
    readonly profiles: {
      readonly desktop: {
        readonly plugins: readonly Readonly<Record<string, unknown>>[];
      };
    };
  };
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      desktop: {
        plugins: distributionPolicy.profiles.desktop.plugins.filter(
          (plugin) => typeof plugin.package === 'string' && packages.has(plugin.package),
        ),
      },
    },
  });
  try {
    const catalog = await stageWorkspaceBundledPluginCatalog(
      workspaceRoot,
      policy,
      'desktop',
      catalogRoot,
    );
    await writeFile(path.join(catalogRoot, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
    return Object.freeze({
      root: catalogRoot,
      catalog,
      async dispose(): Promise<void> {
        await rm(catalogRoot, { recursive: true, force: true });
      },
    });
  } catch (error) {
    await rm(catalogRoot, { recursive: true, force: true });
    throw error;
  }
}

/** 从发行策略启动真实目录。 */
export async function startOfficialPluginRuntimeFixture(
  packages: ReadonlySet<string>,
): Promise<OfficialPluginRuntimeFixture> {
  const staged = await stageOfficialPluginCatalog(packages);
  const host = await startFilesystemPluginRuntimeHost({ bundledRoot: staged.root });
  const failed = host.catalog
    .filter((entry) => entry.state !== 'active' && entry.state !== 'degraded')
    .map((entry) => Object.freeze({ ...entry }));
  if (host.diagnostics.length > 0 || failed.length > 0) {
    await host.revoke();
    await staged.dispose();
    throw new Error(
      `桌面发行目录没有完整激活：${JSON.stringify({ diagnostics: host.diagnostics, failed })}`,
    );
  }
  return Object.freeze({
    host,
    async dispose(): Promise<void> {
      await host.revoke();
      await staged.dispose();
    },
  });
}
