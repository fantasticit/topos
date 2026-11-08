import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';

import {
  duplicateCapabilityIdentities,
  pluginModelSlotIssueOf,
} from './capability-declarations.js';
import type { LocalExecutablePluginCandidate } from './candidate-pipeline.js';
import type { PluginRuntimeDiagnostic } from './host-runtime-contract.js';
import { importPluginModule, pluginModuleOf } from './module-loader.js';
import { pluginPackageDigest } from './package-digest.js';

function rejection(
  packageRoot: string,
  reason: unknown,
  pluginId?: string,
): PluginRuntimeDiagnostic {
  return {
    source: 'local',
    code: 'PLUGIN_LOCAL_DISCOVERY_FAILED',
    packageRoot,
    reason: reason instanceof Error ? reason.message : String(reason),
    ...(pluginId === undefined ? {} : { pluginId }),
  };
}

function manifestIssue(manifest: ToposPluginManifest): string | undefined {
  if (manifest.capability.pinnedReason !== undefined) {
    return '本地插件不能声明固定启用。';
  }
  if (manifest.declares.surfaces.some((surface) => surface.execution === 'embedded')) {
    return '本地插件仅支持隔离界面。';
  }
  if (
    manifest.migration !== undefined ||
    (manifest.declares.expertPackageMigrations?.length ?? 0) > 0
  ) {
    return '本地插件暂不支持声明迁移入口。';
  }
  return pluginModelSlotIssueOf(manifest);
}

async function localCandidate(
  packageRoot: string,
): Promise<LocalExecutablePluginCandidate | PluginRuntimeDiagnostic> {
  let manifest: ToposPluginManifest | undefined;
  try {
    // 摘要先遍历整个包树，拒绝符号链接，再读取清单和校验入口。
    const digest = await pluginPackageDigest(packageRoot);
    const manifestPath = path.join(packageRoot, 'package.json');
    if (!(await lstat(manifestPath)).isFile()) {
      throw new Error('插件清单必须是包内的普通文件。');
    }
    manifest = parseToposPluginManifest(await readFile(manifestPath, 'utf8'));
    const issue = manifestIssue(manifest);
    if (issue !== undefined) {
      return rejection(packageRoot, issue, manifest.id);
    }
    const entry = path.join(packageRoot, manifest.runtime.entry);
    if (!(await lstat(entry)).isFile()) {
      throw new Error('插件运行入口必须是包内的普通文件。');
    }
    return {
      manifest,
      source: 'local',
      packageRoot,
      digest,
      async load() {
        if (
          !(await lstat(path.dirname(packageRoot))).isDirectory() ||
          (await pluginPackageDigest(packageRoot)) !== digest
        ) {
          throw new Error('本地插件内容已变更。请重新启动桌面后台服务后再启用。');
        }
        return pluginModuleOf(await importPluginModule(entry));
      },
    };
  } catch (error) {
    return rejection(packageRoot, error, manifest?.id);
  }
}

async function localPackages(root: string): Promise<readonly string[]> {
  const info = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  });
  if (info === undefined) {
    return [];
  }
  if (!info.isDirectory()) {
    throw new Error('本地插件根必须是真实目录。');
  }
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => path.join(root, entry.name))
    .sort();
}

function duplicatePluginIds(manifests: readonly ToposPluginManifest[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { id } of manifests) {
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }
  return duplicates;
}

export async function loadLocalPluginCandidates(
  root: string,
  reserved: readonly ToposPluginManifest[],
): Promise<{
  readonly candidates: readonly LocalExecutablePluginCandidate[];
  readonly rejected: readonly PluginRuntimeDiagnostic[];
}> {
  const candidates: LocalExecutablePluginCandidate[] = [];
  const rejected: PluginRuntimeDiagnostic[] = [];
  let packages: readonly string[];
  try {
    packages = await localPackages(root);
  } catch (error) {
    return { candidates, rejected: [rejection(root, error)] };
  }
  const results = await Promise.all(packages.map((packageRoot) => localCandidate(packageRoot)));
  const manifests = [
    ...reserved,
    ...results.flatMap((one) => ('manifest' in one ? [one.manifest] : [])),
  ];
  const duplicateIds = duplicatePluginIds(manifests);
  const capabilityConflicts = duplicateCapabilityIdentities(manifests, true);
  for (const result of results) {
    if (!('manifest' in result)) {
      rejected.push(result);
      continue;
    }
    const { id } = result.manifest;
    const conflict = duplicateIds.has(id) ? `插件标识 ${id} 重复。` : capabilityConflicts.get(id);
    if (conflict === undefined) {
      candidates.push(result);
    } else {
      rejected.push(rejection(result.packageRoot, conflict, id));
    }
  }
  return { candidates, rejected };
}
