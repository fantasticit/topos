import { cp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';

import {
  generateBundledPluginCatalog,
  parsePluginDistributionPolicy,
  type BundledPluginCatalog,
  type BundledPluginPackage,
} from './bundled-catalog.js';
import { pluginPackageDigest } from './installed-discovery.js';

async function workspacePluginPackages(
  workspaceRoot: string,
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
    if (parsed.toposPlugin === undefined) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- digest order must follow the sorted package inventory.
    const digest = await pluginPackageDigest(packageRoot, {
      ignoredRootDirectories: ['node_modules'],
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
  return generateBundledPluginCatalog(
    parsePluginDistributionPolicy(policyText),
    profile,
    await workspacePluginPackages(workspaceRoot),
  );
}

function copyFilter(packageRoot: string): (source: string) => boolean {
  return (source) => {
    const relative = path.relative(packageRoot, source);
    return relative !== 'node_modules' && !relative.startsWith(`node_modules${path.sep}`);
  };
}

export async function stageWorkspaceBundledPluginCatalog(
  workspaceRoot: string,
  policyText: string,
  profile: string,
  catalogRoot: string,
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
  await rm(packagesRoot, { recursive: true, force: true });
  await mkdir(packagesRoot, { recursive: true });
  const entries = [];
  for (const entry of generated.entries) {
    const source = path.resolve(resolvedWorkspace, entry.packageRoot);
    const digestDirectory = entry.digest.slice('sha256:'.length);
    const relative = path.posix.join('packages', entry.pluginKey, digestDirectory);
    const destination = path.resolve(resolvedCatalog, relative);
    // eslint-disable-next-line no-await-in-loop -- staging order follows the resolved dependency graph.
    await cp(source, destination, { recursive: true, filter: copyFilter(source) });
    // eslint-disable-next-line no-await-in-loop -- copied bytes are verified before entering the catalog.
    const stagedDigest = await pluginPackageDigest(destination);
    if (stagedDigest !== entry.digest) {
      throw new Error(`插件 ${entry.manifest.id} staging 摘要不一致。`);
    }
    entries.push(Object.freeze({ ...entry, packageRoot: relative }));
  }
  return Object.freeze({ ...generated, entries: Object.freeze(entries) });
}
