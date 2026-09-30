import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { PluginManifestError, parseToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';

import type { PluginCandidate } from './candidate-pipeline.js';

export type PluginDiscoveryErrorCode =
  | 'PLUGIN_MANIFEST_INVALID'
  | 'PLUGIN_DIGEST_FAILED'
  | 'PLUGIN_ENTRY_INVALID';

export interface RejectedPluginCandidate {
  readonly directory: string;
  readonly packageRoot: string;
  readonly code: PluginDiscoveryErrorCode;
  readonly reason: string;
}

export interface InstalledPluginDiscovery {
  readonly candidates: readonly PluginCandidate[];
  readonly rejected: readonly RejectedPluginCandidate[];
}

export interface InstalledPluginDiscoveryOptions {
  readonly importModule?: ((entryPath: string) => Promise<unknown>) | undefined;
}

class DigestError extends Error {}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

async function fileDigests(root: string, current: string): Promise<readonly string[]> {
  const lines: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (entry.isSymbolicLink()) {
      throw new DigestError(`插件目录含符号链接：${full}。`);
    }
    if (entry.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- 摘要必须覆盖确定的完整目录树。
      lines.push(...(await fileDigests(root, full)));
    } else if (entry.isFile()) {
      // eslint-disable-next-line no-await-in-loop -- 与路径一起按确定顺序进入摘要。
      const bytes = await readFile(full);
      const relative = path.relative(root, full).split(path.sep).join('/');
      lines.push(`${relative}\0${sha256(bytes)}`);
    }
  }
  return lines;
}

export async function pluginPackageDigest(root: string): Promise<string> {
  const lines = await fileDigests(root, root);
  return `sha256:${sha256([...lines].sort().join('\n'))}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): PluginDiscoveryErrorCode {
  if (error instanceof DigestError) {
    return 'PLUGIN_DIGEST_FAILED';
  }
  return error instanceof PluginManifestError
    ? 'PLUGIN_MANIFEST_INVALID'
    : 'PLUGIN_ENTRY_INVALID';
}

function pluginModuleOf(value: unknown): ToposPluginModule {
  const raw = value as { readonly default?: unknown; readonly activate?: unknown };
  const candidate = raw?.default ?? value;
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    typeof (candidate as { readonly activate?: unknown }).activate !== 'function'
  ) {
    throw new TypeError('插件入口必须导出带 activate() 的模块。');
  }
  return candidate as ToposPluginModule;
}

async function defaultImportModule(entryPath: string): Promise<unknown> {
  return import(pathToFileURL(entryPath).href);
}

async function readCandidate(
  parent: string,
  directory: string,
  importModule: (entryPath: string) => Promise<unknown>,
): Promise<PluginCandidate | RejectedPluginCandidate> {
  const packageRoot = path.join(parent, directory);
  try {
    const manifest = parseToposPluginManifest(
      await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
    );
    const installedManifest = Object.freeze({
      ...manifest,
      capability: Object.freeze({ ...manifest.capability, defaultEnabled: false }),
    });
    const entryPath = path.join(packageRoot, installedManifest.runtime.entry);
    const digest = await pluginPackageDigest(packageRoot);
    return Object.freeze({
      manifest: installedManifest,
      source: 'installed' as const,
      packageRoot,
      digest,
      async load() {
        return pluginModuleOf(await importModule(entryPath));
      },
    });
  } catch (error) {
    return Object.freeze({
      directory,
      packageRoot,
      code: codeOf(error),
      reason: messageOf(error),
    });
  }
}

function isCandidate(
  value: PluginCandidate | RejectedPluginCandidate,
): value is PluginCandidate {
  return 'manifest' in value;
}

function safeDirectory(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\');
}

export async function discoverInstalledPlugins(
  parent: string,
  options: InstalledPluginDiscoveryOptions = {},
): Promise<InstalledPluginDiscovery> {
  let entries;
  try {
    entries = await readdir(parent, { withFileTypes: true });
  } catch {
    return Object.freeze({ candidates: Object.freeze([]), rejected: Object.freeze([]) });
  }
  const directories = entries
    .filter((entry) => entry.isDirectory() && safeDirectory(entry.name))
    .map((entry) => entry.name)
    .sort();
  const importModule = options.importModule ?? defaultImportModule;
  const discovered = await Promise.all(
    directories.map(async (directory) => readCandidate(parent, directory, importModule)),
  );
  return Object.freeze({
    candidates: Object.freeze(discovered.filter(isCandidate)),
    rejected: Object.freeze(
      discovered.filter((one): one is RejectedPluginCandidate => !isCandidate(one)),
    ),
  });
}
