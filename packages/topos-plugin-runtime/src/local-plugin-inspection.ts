import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import {
  duplicateCapabilityIdentities,
  pluginModelSlotIssueOf,
} from './capability-declarations.js';
import { resolvePluginGraph } from './dependency-graph.js';
import { pluginPackageDigest } from './package-digest.js';
import { pluginProtocolIncompatibility } from './protocol-negotiation.js';
import { visitPluginFiles } from './plugin-package-files.js';
import { requireLocalRuntimeDependencies } from './local-plugin-dependencies.js';

export function localManifestIssue(manifest: ToposPluginManifest): string | undefined {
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

export interface LocalPluginInspection {
  readonly manifest: ToposPluginManifest;
  readonly digest: string;
  readonly blockingIssues: readonly string[];
  readonly optionalIssues: readonly string[];
}

/** 只读取声明和字节，不导入模块或执行安装脚本。 */
export async function inspectLocalPlugin(
  root: string,
  reserved: readonly ToposPluginManifest[],
  signal?: AbortSignal,
): Promise<LocalPluginInspection> {
  await visitPluginFiles(root, async () => undefined, signal);
  const text = await readFile(path.join(root, 'package.json'), 'utf8');
  const manifest = parseToposPluginManifest(text);
  if (!(await lstat(path.join(root, manifest.runtime.entry))).isFile()) {
    throw new Error('插件运行入口缺失，请选择完整的预构建插件目录。');
  }
  const blockingIssues: string[] = [];
  const localIssue = localManifestIssue(manifest);
  if (localIssue !== undefined) {
    blockingIssues.push(localIssue);
  }
  const protocol = pluginProtocolIncompatibility(manifest);
  if (protocol !== undefined) {
    blockingIssues.push(protocol.code);
  }
  if ((manifest.runtime.nativeCapabilities?.length ?? 0) > 0) {
    blockingIssues.push('PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE');
  }
  if (duplicateCapabilityIdentities([...reserved, manifest], true).has(manifest.id)) {
    blockingIssues.push('PLUGIN_CAPABILITY_CONFLICT');
  }
  const graph = resolvePluginGraph([...reserved, manifest]);
  blockingIssues.push(
    ...graph.blocked.filter((issue) => issue.pluginId === manifest.id).map((issue) => issue.code),
  );
  await requireLocalRuntimeDependencies(root, JSON.parse(text) as Record<string, unknown>);
  signal?.throwIfAborted();
  return {
    manifest,
    digest: await pluginPackageDigest(root),
    blockingIssues,
    optionalIssues: graph.degraded
      .filter((issue) => issue.pluginId === manifest.id)
      .map((issue) => issue.code),
  };
}
