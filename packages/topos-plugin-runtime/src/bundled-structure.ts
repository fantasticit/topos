/**
 * 随发行物插件目录的结构核对（`openspec/changes/topos-bundled-catalog-trust`）。
 *
 * 只做不读文件内容的核对：内容寻址目录名与清单摘要一致、包根是普通目录、声明过的入口是普通
 * 文件。逐字节摘要对与宿主代码同处一个安装目录的插件目录不提供额外防护（design §1），
 * 因此组合根只对那一份目录选这条路；其余来源仍走 `pluginPackageDigest` 全量。
 */
import { lstat } from 'node:fs/promises';
import path from 'node:path';

import type { BundledPluginCatalogEntry } from './bundled-catalog.js';

/** `'full'`：逐文件 sha256 与清单摘要比对；`'structural'`：只做本文件的结构核对。 */
export type BundledContentVerification = 'full' | 'structural';

export type BundledStructureIssue =
  | { readonly code: 'PLUGIN_PACKAGE_LAYOUT_INVALID'; readonly reason: string }
  | { readonly code: 'PLUGIN_ENTRY_INVALID'; readonly reason: string };

const DIGEST_PREFIX = 'sha256:';

async function kindOf(target: string): Promise<'file' | 'directory' | 'other' | 'missing'> {
  try {
    const info = await lstat(target);
    if (info.isFile()) {
      return 'file';
    }
    return info.isDirectory() ? 'directory' : 'other';
  } catch {
    return 'missing';
  }
}

/**
 * 插件包在发行目录里的落点：`packages/<pluginKey>/<摘要十六进制>`。**唯一一份**——
 * `stageWorkspaceBundledPluginCatalog` 按它落盘，结构核对按它比对；摘要不是 `sha256:` 形状时没有落点。
 */
export function contentAddressedPackageRoot(pluginKey: string, digest: string): string | undefined {
  if (!digest.startsWith(DIGEST_PREFIX)) {
    return undefined;
  }
  return path.posix.join('packages', pluginKey, digest.slice(DIGEST_PREFIX.length));
}

function contentAddressedRootOf(entry: BundledPluginCatalogEntry): string | undefined {
  return contentAddressedPackageRoot(entry.pluginKey, entry.digest);
}

function layoutIssue(reason: string): BundledStructureIssue {
  return Object.freeze({ code: 'PLUGIN_PACKAGE_LAYOUT_INVALID' as const, reason });
}

/** 包根形状与入口文件；返回第一处问题，全部满足时返回 `undefined`。 */
export async function bundledPackageStructureIssue(
  entry: BundledPluginCatalogEntry,
  catalogRoot: string,
): Promise<BundledStructureIssue | undefined> {
  const expected = contentAddressedRootOf(entry);
  const declared = path.relative(
    path.resolve(catalogRoot),
    path.resolve(catalogRoot, entry.packageRoot),
  );
  if (expected === undefined || declared.split(path.sep).join('/') !== expected) {
    return layoutIssue('插件包目录名与发行目录记录的内容摘要不一致。');
  }
  const packageRoot = path.resolve(catalogRoot, entry.packageRoot);
  if ((await kindOf(packageRoot)) !== 'directory') {
    return layoutIssue('插件包目录不存在或不是普通目录。');
  }
  const entries = [
    entry.manifest.runtime.entry,
    ...(entry.manifest.migration === undefined ? [] : [entry.manifest.migration.entry]),
  ];
  const kinds = await Promise.all(
    entries.map((relative) => kindOf(path.resolve(packageRoot, relative))),
  );
  return kinds.every((kind) => kind === 'file')
    ? undefined
    : Object.freeze({
        code: 'PLUGIN_ENTRY_INVALID' as const,
        reason: '插件声明的入口文件不存在或不是普通文件。',
      });
}

/** 生产依赖根必须是普通目录（符号链接也不行，与全量摘要拒绝符号链接同一立场）。 */
export async function bundledDependencyRootPresent(dependencyRoot: string): Promise<boolean> {
  return (await kindOf(dependencyRoot)) === 'directory';
}
