import { readFileSync } from 'node:fs';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  parsePluginDistributionPolicy,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { capabilityBlocksFromManifests } from '@/host-capabilities.js';

const WORKSPACE_ROOT = path.resolve(process.cwd(), '../..');
const POLICY = parsePluginDistributionPolicy(
  readFileSync(path.join(WORKSPACE_ROOT, 'distribution/topos-plugin-bundles.json'), 'utf8'),
);
const DESKTOP_PROFILE = POLICY.profiles.desktop;
if (DESKTOP_PROFILE === undefined) {
  throw new Error('插件发行策略缺少 desktop profile。');
}

const MANIFESTS = DESKTOP_PROFILE.plugins.map((selection) => {
  const directory = selection.package.replace('@topos/', 'topos-');
  return parseToposPluginManifest(
    readFileSync(path.join(WORKSPACE_ROOT, 'packages', directory, 'package.json'), 'utf8'),
  );
});

export const CAPABILITY_BLOCKS = capabilityBlocksFromManifests(MANIFESTS);

export const TEST_PLUGIN_CATALOG: readonly PluginRuntimeCatalogEntry[] = MANIFESTS.map(
  (manifest) => ({
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: path.join(WORKSPACE_ROOT, 'packages', manifest.id.replace('@topos/', 'topos-')),
    digest: `fixture:${manifest.id}`,
    state: 'active',
  }),
);
