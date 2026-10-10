/**
 * 桌面端铺包对**真实官方插件**的接线验收（自 `topos-desktop/test` 迁入）。
 *
 * 这几条断言要的是「发行清单里确有那样一个插件」：声明不带 sidecar 资产的、依赖
 * `proper-lockfile` 的、声明 `sharp` 原生运行时依赖的。平台包的用例只守通用铺包逻辑，
 * 空清单或删掉任一官方插件都不能让它们变红（总体设计 §20.1）；具体插件在不在，由本包守。
 *
 * 铺包脚本是桌面端的 `.mjs`，按文件 URL 动态加载：本包不为它维护一份类型声明。
 *
 * catalog 读 `prepare-bundle` 铺好的那一份（`PLUGIN_CATALOG_DIR`），与桌面端自己的铺包用例
 * 同一前提，不在这里重铺：整份 catalog 重铺要三十多秒的满盘 I/O，与本包两路并发的
 * 其它 beforeAll 抢盘，实测会把无关用例拖到超时。sidecar 只要几秒，照旧铺到临时目录。
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const DESKTOP_ROOT = path.join(REPO_ROOT, 'packages', 'topos-desktop');

interface SidecarScripts {
  readonly DESKTOP_CATALOG_PACKAGES: readonly string[];
  readonly PLUGIN_CATALOG_DIR: string;
  readonly SIDECAR_PACKAGES: readonly { readonly name: string }[];
  stageSidecar(target: string): Promise<void>;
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
    readonly sidecarAssets?: boolean;
    readonly runtimeDependencies?: readonly string[];
  };
}

let scripts: SidecarScripts;
let scratch = '';
let catalogRoot = '';
let sidecarRoot = '';
let catalog: StagedPluginCatalog;

function manifestOf(entry: StagedPluginCatalog['entries'][number]): PackageManifest {
  return JSON.parse(
    readFileSync(path.join(catalogRoot, entry.packageRoot, 'package.json'), 'utf8'),
  ) as PackageManifest;
}

function buildLikeEnv(): NodeJS.ProcessEnv {
  const { NODE_PATH, NODE_OPTIONS, ...rest } = process.env;
  void NODE_PATH;
  void NODE_OPTIONS;
  return rest;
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
  scratch = await mkdtemp(path.join(tmpdir(), 'topos-desktop-sidecar-'));
  sidecarRoot = path.join(scratch, 'sidecar');
  await scripts.stageSidecar(sidecarRoot);
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
}, 120_000);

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

  it('声明不携带 sidecar 资产的发行插件只进独立 catalog', () => {
    const packages = catalog.entries.flatMap((entry) => {
      const manifest = manifestOf(entry);
      return manifest.topos?.sidecarAssets === false && manifest.name === entry.manifest.id
        ? [entry.manifest.id]
        : [];
    });

    expect(packages.length).toBeGreaterThan(0);
    const sidecarPackages = scripts.SIDECAR_PACKAGES.map((entry) => entry.name);
    for (const packageName of packages) {
      expect(scripts.DESKTOP_CATALOG_PACKAGES).toContain(packageName);
      expect(sidecarPackages).not.toContain(packageName);
      expect(existsSync(path.join(sidecarRoot, 'node_modules', ...packageName.split('/')))).toBe(
        false,
      );
    }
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

  it('把 sharp 的平台可选原生链铺进 desktop catalog，并能从每个声明它的插件入口真实解码 WebP', async () => {
    const matches = catalog.entries.filter((entry) =>
      manifestOf(entry).topos?.runtimeDependencies?.includes('sharp'),
    );
    expect(matches.length).toBeGreaterThan(0);
    const fixtures: string[] = [];
    for (const entry of matches) {
      const assets = path.join(catalogRoot, entry.packageRoot, 'assets');
      if (!existsSync(assets)) {
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- 按目录顺序收集随包分发的 WebP 素材。
      for (const file of await readdir(assets, { recursive: true, withFileTypes: true })) {
        if (file.isFile() && file.name.endsWith('.webp')) {
          fixtures.push(path.join(file.parentPath, file.name));
        }
      }
    }
    const fixture = fixtures.sort()[0];
    expect(fixture).toBeDefined();
    for (const entry of matches) {
      const entryPath = path.join(catalogRoot, entry.packageRoot, entry.manifest.runtime.entry);
      // eslint-disable-next-line no-await-in-loop -- 每个声明者都要从自己的入口位置解析到原生链。
      await expectDecodesWebp(entryPath, fixture!);
    }
  }, 120_000);
});

/** 从插件入口位置解析 sharp，在不带测试环境变量的 Node 中解码一张 WebP。 */
async function expectDecodesWebp(entryPath: string, fixture: string): Promise<void> {
  const script = `
      const { createRequire } = require('node:module');
      const requireFromEntry = createRequire(${JSON.stringify(entryPath)});
      const sharp = requireFromEntry('sharp');
      sharp(${JSON.stringify(fixture)}).raw().toBuffer({ resolveWithObject: true })
        .then(({ info }) => {
          process.stdout.write(JSON.stringify({ width: info.width, height: info.height }));
        })
        .catch((error) => { console.error(error); process.exit(1); });
    `;
  const result = await execFileAsync(process.execPath, ['-e', script], {
    cwd: catalogRoot,
    env: buildLikeEnv(),
  });
  const dimensions = JSON.parse(result.stdout) as { width: number; height: number };
  expect(dimensions.width).toBeGreaterThan(0);
  expect(dimensions.height).toBeGreaterThan(0);
}
