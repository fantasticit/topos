import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

/**
 * 平台用例的缺省插件目录：**只含合成清单**，不读取发行策略、不碰任何官方插件包（总体设计
 * §20.1）。删掉或清空任何一个官方插件都不该让平台用例变红；需要官方插件真实清单的接线用例
 * 在 `@topos/plugin-acceptance` 里装配。
 *
 * 条目声明一格 Embedding 模型槽：模型绑定与辅助模型通道的平台用例要一格可绑定的槽。
 */
export const TEST_PLUGIN_CATALOG: readonly PluginRuntimeCatalogEntry[] = syntheticPluginCatalog([
  syntheticPluginManifest({
    id: '@fixture/platform-alpha',
    key: 'fixture-alpha',
    title: '合成能力甲',
    modelSlots: [
      {
        key: 'fixture.alpha:vector',
        title: '合成向量模型',
        optional: true,
        requirements: { anyOf: [{ purpose: 'embedding', inputModalities: ['text'] }] },
      },
    ],
  }),
]);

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
