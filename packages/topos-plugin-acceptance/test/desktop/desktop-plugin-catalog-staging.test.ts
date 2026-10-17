/**
 * 桌面端铺包对**真实官方插件**的接线验收（自 `topos-desktop/test` 迁入）。
 *
 * 这几条断言要的是「发行清单里确有那样一个插件」：依赖 `proper-lockfile` 的那一类。
 * 平台包的用例只守通用铺包逻辑，
 * 空清单或删掉任一官方插件都不能让它们变红（总体设计 §20.1）；具体插件在不在，由本包守。
 *
 * 铺包脚本是桌面端的 `.mjs`，按文件 URL 动态加载：本包不为它维护一份类型声明。
 *
 * catalog 读 `prepare-bundle` 铺好的那一份（`PLUGIN_CATALOG_DIR`），与桌面端自己的铺包用例
 * 同一前提，不在这里重铺：整份 catalog 重铺要三十多秒的满盘 I/O，与本包两路并发的
 * 其它 beforeAll 抢盘，实测会把无关用例拖到超时。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const DESKTOP_ROOT = path.join(REPO_ROOT, 'packages', 'topos-desktop');

interface SidecarScripts {
  readonly DESKTOP_CATALOG_PACKAGES: readonly string[];
  readonly PLUGIN_CATALOG_DIR: string;
}

interface StagedPluginCatalog {
  readonly entries: readonly {
    readonly manifest: { readonly id: string; readonly runtime: { readonly entry: string } };
    readonly packageRoot: string;
  }[];
}

interface PackageManifest {
  readonly name?: string;
  readonly files?: readonly string[];
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly topos?: {
    readonly runtimeDependencies?: readonly string[];
  };
}

let scripts: SidecarScripts;
let catalogRoot = '';
let catalog: StagedPluginCatalog;

function manifestOf(entry: StagedPluginCatalog['entries'][number]): PackageManifest {
  return JSON.parse(
    readFileSync(path.join(catalogRoot, entry.packageRoot, 'package.json'), 'utf8'),
  ) as PackageManifest;
}

beforeAll(async () => {
  scripts = (await import(
    pathToFileURL(path.join(DESKTOP_ROOT, 'scripts', 'build-sidecar.mjs')).href
  )) as SidecarScripts;
  catalogRoot = scripts.PLUGIN_CATALOG_DIR;
  const catalogFile = path.join(catalogRoot, 'plugin-catalog.json');
  if (!existsSync(catalogFile)) {
    throw new Error(`${catalogFile} 不存在：先跑 topos-desktop 的 scripts/prepare-bundle.mjs。`);
  }
  catalog = JSON.parse(readFileSync(catalogFile, 'utf8')) as StagedPluginCatalog;
}, 60_000);

describe('桌面端铺包与官方插件', () => {
  it('catalog 包名只从 desktop 发行策略读取，平台不复制提供方名单', () => {
    const policy = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'distribution', 'topos-plugin-bundles.json'), 'utf8'),
    ) as { profiles: { desktop: { plugins: readonly { package: string }[] } } };
    expect(policy.profiles.desktop.plugins.length).toBeGreaterThan(0);
    expect(scripts.DESKTOP_CATALOG_PACKAGES).toEqual(
      policy.profiles.desktop.plugins.map((selection) => selection.package),
    );
  });

  it('发行插件 package.json#files 声明且源包里确有的每一项都铺进了 catalog（许可文件随包走）', () => {
    const sourceRoots = new Map(
      readdirSync(path.join(REPO_ROOT, 'packages'))
        .map((dir) => path.join(REPO_ROOT, 'packages', dir))
        .filter((dir) => existsSync(path.join(dir, 'package.json')))
        .map((dir) => [
          (JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as PackageManifest)
            .name,
          dir,
        ]),
    );
    const missing = catalog.entries.flatMap((entry) => {
      const source = sourceRoots.get(entry.manifest.id);
      return (manifestOf(entry).files ?? [])
        .filter((item) => source !== undefined && existsSync(path.join(source, item)))
        .filter((item) => !existsSync(path.join(catalogRoot, entry.packageRoot, item)))
        .map((item) => `${entry.manifest.id}: ${item}`);
    });

    expect(
      catalog.entries.some((entry) => (manifestOf(entry).files ?? []).includes('licenses')),
    ).toBe(true);
    expect(missing).toEqual([]);
  });

  it('发行插件的外部运行时依赖按真实依赖树铺入 catalog', () => {
    const selected = new Set(scripts.DESKTOP_CATALOG_PACKAGES);
    const consumers = catalog.entries.flatMap((entry) => {
      if (!selected.has(entry.manifest.id)) {
        return [];
      }
      return Object.hasOwn(manifestOf(entry).dependencies ?? {}, 'proper-lockfile')
        ? [path.join(catalogRoot, entry.packageRoot, 'package.json')]
        : [];
    });
    expect(consumers.length).toBeGreaterThan(0);

    for (const manifestFile of consumers) {
      const consumer = createRequire(manifestFile);
      const lock = consumer.resolve('proper-lockfile');
      const dependencies = createRequire(lock);
      expect(typeof dependencies('graceful-fs').readFile).toBe('function');
      expect(typeof dependencies('retry').operation).toBe('function');
      expect(dependencies('signal-exit')).toBeDefined();
      expect(typeof consumer('proper-lockfile').lock).toBe('function');
    }
  });

  /**
   * **文档渲染的 PDFium wasm 跟着插件进了插件目录。**
   *
   * 渲染库只被文档渲染插件依赖：它在插件目录的依赖树里。PDFium 按 `import.meta.url` 读同包的
   * `dist/pdfium.wasm`：少了它，启动不报错，第一次光栅化才失败——所以判据落在「从插件目录加载得起来」。
   */
  it('文档渲染的 PDFium wasm 在插件目录里且加载得起来', async () => {
    const modules = path.join(catalogRoot, 'node_modules');
    const pdfium = path.join(modules, '@hyzyla', 'pdfium', 'dist');
    expect(existsSync(path.join(modules, '@topos', 'document-render', 'dist', 'index.js'))).toBe(
      true,
    );
    expect(statSync(path.join(pdfium, 'pdfium.wasm')).size).toBeGreaterThan(1024 * 1024);
    const loaded = (await import(pathToFileURL(path.join(pdfium, 'index.esm.js')).href)) as {
      PDFiumLibrary: { init(): Promise<{ destroy(): void }> };
    };
    const engine = await loaded.PDFiumLibrary.init();
    engine.destroy();
  });
});
