import { readFileSync } from 'node:fs';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { capabilityBlocksFromManifests } from '@/host-capabilities.js';

const PACKAGE_DIRS = [
  'topos-plugin-work',
  'topos-plugin-subagent',
  'topos-plugin-external-agent',
  'topos-plugin-team',
  'topos-plugin-workflow',
  'topos-plugin-memory',
  'topos-plugin-context',
  'topos-plugin-artifact',
  'topos-plugin-skill',
  'topos-plugin-mcp',
  'topos-plugin-assistant-channels',
  'topos-plugin-desktop-pet',
  'topos-plugin-app-theme',
  'topos-plugin-image-understanding',
  'topos-plugin-image-generation',
  'topos-plugin-wiki',
  'topos-plugin-automation',
] as const;

const MANIFESTS = PACKAGE_DIRS.map((directory) =>
  parseToposPluginManifest(
    readFileSync(path.join(process.cwd(), '..', directory, 'package.json'), 'utf8'),
  ),
);

export const CAPABILITY_BLOCKS = capabilityBlocksFromManifests(MANIFESTS);

export const TEST_PLUGIN_CATALOG: readonly PluginRuntimeCatalogEntry[] = MANIFESTS.map(
  (manifest) => ({
    manifest,
    source: 'bundled',
    packageRoot: path.join(process.cwd(), '..', manifest.id.replace('@topos/', 'topos-')),
    digest: `fixture:${manifest.id}`,
    state: 'active',
  }),
);
