import { cp, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';

import {
  generateBundledPluginCatalog,
  parsePluginDistributionPolicy,
  type BundledPluginCatalog,
  type BundledPluginPackage,
} from './bundled-catalog.js';
import { boundedPool, settleAll } from './bounded-concurrency.js';
import { contentAddressedPackageRoot } from './bundled-structure.js';
import { pluginPackageDigest } from './package-digest.js';
import { pruneSourceMaps } from './prune-source-maps.js';
import { stageRuntimeDependencies, type RuntimeDependencyTarget } from './runtime-dependencies.js';

/** 插件级暂存同时在途的上限：每个插件内部的摘要还各自占读槽，这里只限制 cp 与回验的扇出。 */
const STAGE_CONCURRENCY = 4;

/** npm 无论 `files` 怎么写都会随包发布的根文件。 */
const ALWAYS_PUBLISHED = /^(?:readme|license|licence)(?:\..*)?$/iu;

/**
 * 插件包按 npm 发布语义要进发行物的根条目：`package.json#files` 声明的、
 * `package.json` 本身，以及 README / LICENSE。`src/`、`test/`、`coverage/` 之类
 * 开发期目录不在其中——此前整包照搬，它们随 catalog 一起进了安装包。
 *
 * 运行期确实要读的文件不在 `files` 里，正确做法是把它补进那个包的 `files`，
 * 而不是在这里放宽。为保持判定简单可核，`files` 只接受根层名字，不接受通配与子路径。
 */
async function publishedRootEntries(
  packageRoot: string,
  manifest: Readonly<Record<string, unknown>>,
): Promise<ReadonlySet<string>> {
  const files = manifest.files;
  if (!Array.isArray(files) || files.some((one) => typeof one !== 'string')) {
    throw new Error(
      `插件 ${String(manifest.name)} 未声明 package.json#files：发行物只收声明过的文件，请先补上。`,
    );
  }
  const declared = new Set<string>();
  for (const raw of files as string[]) {
    const name = raw.replace(/^\.\//u, '').replace(/\/+$/u, '');
    if (name === '' || /[\\/*?{}[\]!]/u.test(name) || name === 'node_modules') {
      throw new Error(
        `插件 ${String(manifest.name)} 的 files 条目「${raw}」不受支持：只接受根层的文件或目录名。`,
      );
    }
    declared.add(name);
  }
  const included = new Set<string>();
  for (const entry of await readdir(packageRoot, { withFileTypes: true })) {
    if (
      declared.has(entry.name) ||
      entry.name === 'package.json' ||
      (entry.isFile() && ALWAYS_PUBLISHED.test(entry.name))
    ) {
      included.add(entry.name);
    }
  }
  return included;
}

async function publishedRootEntriesAt(packageRoot: string): Promise<ReadonlySet<string>> {
  const manifest = JSON.parse(
    await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
  ) as Readonly<Record<string, unknown>>;
  return publishedRootEntries(packageRoot, manifest);
}

/** 只摘要发行策略选中的包：未选中的包不进目录，摘要它只会白读整棵包树。 */
async function workspacePluginPackages(
  workspaceRoot: string,
  selected: ReadonlySet<string>,
): Promise<readonly BundledPluginPackage[]> {
  const packagesRoot = path.join(workspaceRoot, 'packages');
  const directories = (await readdir(packagesRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const found: BundledPluginPackage[] = [];
  for (const directory of directories) {
    const packageRoot = path.join(packagesRoot, directory);
    let text: string;
    try {
      // eslint-disable-next-line no-await-in-loop -- workspace manifest discovery is deterministic.
      text = await readFile(path.join(packageRoot, 'package.json'), 'utf8');
    } catch {
      continue;
    }
    const parsed = JSON.parse(text) as Readonly<Record<string, unknown>>;
    if (parsed.toposPlugin === undefined || !selected.has(parsed.name as string)) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- digest order must follow the sorted package inventory.
    const digest = await pluginPackageDigest(packageRoot, {
      includedRootEntries: await publishedRootEntries(packageRoot, parsed),
    });
    found.push(
      Object.freeze({
        manifest: parseToposPluginManifest(text),
        packageRoot: path.posix.join('packages', directory),
        digest,
      }),
    );
  }
  return Object.freeze(found);
}

export async function generateWorkspaceBundledPluginCatalog(
  workspaceRoot: string,
  policyText: string,
  profile: string,
): Promise<BundledPluginCatalog> {
  const policy = parsePluginDistributionPolicy(policyText);
  const selected = new Set(
    (policy.profiles[profile]?.plugins ?? []).map((selection) => selection.package),
  );
  return generateBundledPluginCatalog(
    policy,
    profile,
    await workspacePluginPackages(workspaceRoot, selected),
  );
}

function copyFilter(
  packageRoot: string,
  published?: ReadonlySet<string>,
): (source: string) => boolean {
  return (source) => {
    const relative = path.relative(packageRoot, source);
    if (relative === '') {
      return true;
    }
    const head = relative.split(path.sep)[0] ?? '';
    return head !== 'node_modules' && (published === undefined || published.has(head));
  };
}

async function copyRuntimePackage(source: string, destination: string): Promise<void> {
  await cp(source, destination, {
    recursive: true,
    dereference: true,
    filter: copyFilter(source),
  });
  await pruneSourceMaps(destination);
}

export interface StageWorkspaceBundledPluginCatalogOptions {
  /**
   * 发行物要跑在哪个平台上。按平台分发的可选原生依赖（sharp、koffi 的二进制包）
   * 由它裁决，**不由构建机决定**；不给即按本机，只适用于本机自用的目录。
   */
  readonly target?: RuntimeDependencyTarget | undefined;
  /** 复制完成后、封存摘要前整备生产依赖；参数是暂存 catalog 根。 */
  readonly prepareRuntimeDependencies?: ((catalogRoot: string) => void | Promise<void>) | undefined;
}

export async function stageWorkspaceBundledPluginCatalog(
  workspaceRoot: string,
  policyText: string,
  profile: string,
  catalogRoot: string,
  options: StageWorkspaceBundledPluginCatalogOptions = {},
): Promise<BundledPluginCatalog> {
  const resolvedWorkspace = path.resolve(workspaceRoot);
  const resolvedCatalog = path.resolve(catalogRoot);
  if (resolvedWorkspace === resolvedCatalog) {
    throw new Error('插件目录根不得等于 workspace 根。');
  }
  const generated = await generateWorkspaceBundledPluginCatalog(
    resolvedWorkspace,
    policyText,
    profile,
  );
  const packagesRoot = path.join(resolvedCatalog, 'packages');
  const runtimeDependenciesRoot = path.join(resolvedCatalog, 'node_modules');
  await rm(packagesRoot, { recursive: true, force: true });
  await rm(runtimeDependenciesRoot, { recursive: true, force: true });
  await Promise.all([
    mkdir(packagesRoot, { recursive: true }),
    mkdir(runtimeDependenciesRoot, { recursive: true }),
  ]);
  // 各插件的暂存目录互不相交（以源摘要命名）：复制与回验并发做，结果按目录序汇总。
  const stagePool = boundedPool(STAGE_CONCURRENCY);
  const staged = await settleAll(
    generated.entries.map((entry) =>
      stagePool.run(async () => {
        const source = path.resolve(resolvedWorkspace, entry.packageRoot);
        const sourceDigest = entry.digest.slice('sha256:'.length);
        const stagingRelative = path.posix.join(
          'packages',
          entry.pluginKey,
          `.staging-${sourceDigest}`,
        );
        const stagingDestination = path.resolve(resolvedCatalog, stagingRelative);
        const published = await publishedRootEntriesAt(source);
        await cp(source, stagingDestination, {
          recursive: true,
          filter: copyFilter(source, published),
        });
        // 复制出的字节进目录前先验证。
        const copiedSourceDigest = await pluginPackageDigest(stagingDestination, {
          ignoredRootDirectories: ['node_modules'],
        });
        if (copiedSourceDigest !== entry.digest) {
          throw new Error(`插件 ${entry.manifest.id} staging 摘要不一致。`);
        }
        if (
          published.has('dist') &&
          (await stat(path.join(stagingDestination, 'dist'))).isDirectory()
        ) {
          await pruneSourceMaps(path.join(stagingDestination, 'dist'));
        }
        return { entry, source, relative: stagingRelative, destination: stagingDestination };
      }),
    ),
  );
  await stageRuntimeDependencies({
    repoRoot: resolvedWorkspace,
    packages: staged.map(({ entry, source, relative }) => ({
      dir: path.basename(source),
      name: entry.manifest.id,
      consumer: relative,
    })),
    includeWorkspaceDependencies: true,
    target: options.target,
    copy: (dependencySource, target) =>
      copyRuntimePackage(dependencySource, path.join(resolvedCatalog, target)),
  });
  await options.prepareRuntimeDependencies?.(resolvedCatalog);
  const runtimeDependencies = Object.freeze({
    root: 'node_modules',
    digest: await pluginPackageDigest(runtimeDependenciesRoot),
  });
  // 最终摘要必须覆盖生产依赖闭包，loader 会按同一口径复验；各插件互不相交，并发算。
  const entries = await settleAll(
    staged.map(({ entry, destination: stagingDestination }) =>
      stagePool.run(async () => {
        const digest = await pluginPackageDigest(stagingDestination);
        const relative = contentAddressedPackageRoot(entry.pluginKey, digest);
        if (relative === undefined) {
          throw new Error(`插件包 ${entry.pluginKey} 的摘要形状不对：${digest}`);
        }
        // 目录名与刚算出的完整闭包摘要必须原子对齐。
        await rename(stagingDestination, path.resolve(resolvedCatalog, relative));
        return Object.freeze({ ...entry, packageRoot: relative, digest });
      }),
    ),
  );
  return Object.freeze({
    ...generated,
    entries: Object.freeze(entries),
    runtimeDependencies,
  });
}
