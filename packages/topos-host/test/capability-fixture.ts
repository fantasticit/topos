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

/**
 * 一份**合成**的目录条目：只登记一种派生会话记号。宿主对派生会话的归属只来自目录，用例用它
 * 造一个与真实插件无关的登记者（平台用例不点名任何插件）。
 */
export function derivedSessionFixtureEntry(
  id: string,
  mark: string,
  attested = false,
): PluginRuntimeCatalogEntry {
  const manifest = parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replaceAll('.', '-'),
          title: '合成插件',
          description: '用于验证派生会话归属。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          derivedSessions: [{ mark, attested }],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
  return {
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: path.join('/', 'fixture', id),
    digest: `fixture:${id}`,
    state: 'active',
  };
}

/**
 * 一份**合成**的召唤目录提供方条目（G4）：只声明一个 `summonProviders`。平台用例据它验证开放召唤
 * 引用的通用路径（并目录、只问指名提供方、提供方停用即召唤不了），不点名任何真实插件。
 */
export function summonProviderFixtureEntry(
  id: string,
  title = '合成目录',
): PluginRuntimeCatalogEntry {
  const manifest = parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replaceAll(/[^a-z0-9-]/gu, '-').replace(/^-+/u, ''),
          title,
          description: '用于验证召唤目录。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          summonProviders: [{ id: 'main' }],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
  return {
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: path.join('/', 'fixture', id),
    digest: `fixture:${id}`,
    state: 'active',
  };
}
