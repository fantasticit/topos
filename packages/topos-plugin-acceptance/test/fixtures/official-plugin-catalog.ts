/**
 * 桌面发行策略选中的**真实官方插件**目录（自 `topos-host/test/capability-fixture.ts` 迁入）。
 *
 * 平台包的测试只用合成目录（总体设计 §20.1）；需要官方插件真实清单的跨包接线用例在本包里
 * 装配，目录的唯一来源仍是 `distribution/topos-plugin-bundles.json` 的 desktop profile。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  parsePluginDistributionPolicy,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const POLICY = parsePluginDistributionPolicy(
  readFileSync(path.join(WORKSPACE_ROOT, 'distribution/topos-plugin-bundles.json'), 'utf8'),
);
export const DESKTOP_PROFILE = POLICY.profiles.desktop;
if (DESKTOP_PROFILE === undefined) {
  throw new Error('插件发行策略缺少 desktop profile。');
}

const MANIFESTS = DESKTOP_PROFILE.plugins.map((selection) => {
  const directory = selection.package.replace('@topos/', 'topos-');
  return parseToposPluginManifest(
    readFileSync(path.join(WORKSPACE_ROOT, 'packages', directory, 'package.json'), 'utf8'),
  );
});

export const OFFICIAL_PLUGIN_CATALOG: readonly PluginRuntimeCatalogEntry[] = MANIFESTS.map(
  (manifest) => ({
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: path.join(WORKSPACE_ROOT, 'packages', manifest.id.replace('@topos/', 'topos-')),
    digest: `fixture:${manifest.id}`,
    state: 'active',
  }),
);
