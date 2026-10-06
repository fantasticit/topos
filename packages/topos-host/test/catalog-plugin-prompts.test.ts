import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { catalogPluginPromptsOf } from '@/catalog-plugin-prompts.js';
import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

function hostOf(
  plugins: readonly { readonly id: string; readonly state?: 'active' | 'disabled' }[],
  contributions: readonly {
    readonly pluginId: string;
    readonly id: string;
    readonly value: unknown;
  }[],
): ToposHost {
  const registry = createPluginContributionRegistry();
  for (const contribution of contributions) {
    registry.register(
      { id: contribution.pluginId, version: '1.0.0', generation: 1 },
      'prompt',
      contribution.id,
      contribution.value,
    );
  }
  const host = { pluginContributions: registry } as unknown as ToposHost;
  const catalog = syntheticPluginCatalog(
    plugins.map(({ id }) => syntheticPluginManifest({ id, key: id.replaceAll(/\W/gu, '-') })),
  ).map((entry, index) => ({ ...entry, state: plugins[index]?.state ?? 'active' }));
  installPluginCatalog(host, catalog);
  return host;
}

describe('插件提示词目录投影', () => {
  it('只接纳活动插件的合法目录，并按插件与路径去重', () => {
    const host = hostOf(
      [{ id: '@fixture/active' }, { id: '@fixture/disabled', state: 'disabled' }],
      [
        {
          pluginId: '@fixture/active',
          id: 'one',
          value: { dir: '/fixture/one', flagNames: ['dynamicFlag'] },
        },
        { pluginId: '@fixture/active', id: 'duplicate', value: { dir: '/fixture/one' } },
        { pluginId: '@fixture/active', id: 'invalid-null', value: null },
        { pluginId: '@fixture/active', id: 'invalid-dir', value: { dir: 42 } },
        { pluginId: '@fixture/disabled', id: 'disabled', value: { dir: '/fixture/off' } },
      ],
    );

    expect(catalogPluginPromptsOf(host)).toEqual({
      dirs: [
        {
          dir: '/fixture/one',
          origin: { kind: 'plugin', plugin: '@fixture/active' },
        },
      ],
      flags: { 'plugin.fixture_active': true, dynamicFlag: false },
    });
  });

  it('能力关闭时保留目录来源但关闭对应提示词标志', () => {
    const host = hostOf(
      [{ id: '@fixture/active' }],
      [
        {
          pluginId: '@fixture/active',
          id: 'one',
          value: { dir: '/fixture/one', flagNames: ['dynamicFlag'] },
        },
      ],
    );

    expect(catalogPluginPromptsOf(host, new Set())).toEqual({
      dirs: [
        {
          dir: '/fixture/one',
          origin: { kind: 'plugin', plugin: '@fixture/active' },
        },
      ],
      flags: { 'plugin.fixture_active': false, dynamicFlag: false },
    });
  });

  it('插件停用撤销贡献后，已打开目录所需的动态标志仍声明为 false', () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/active', version: '1.0.0', generation: 1 };
    const revoke = registry.register(plugin, 'prompt', 'one', {
      dir: '/fixture/one',
      flagNames: ['dynamicFlag'],
    });
    const host = { pluginContributions: registry } as unknown as ToposHost;
    installPluginCatalog(
      host,
      syntheticPluginCatalog([syntheticPluginManifest({ id: plugin.id, key: 'active' })]),
    );

    expect(catalogPluginPromptsOf(host).flags).toMatchObject({
      'plugin.fixture_active': true,
      dynamicFlag: false,
    });
    revoke();

    expect(catalogPluginPromptsOf(host, new Set()).flags).toMatchObject({
      'plugin.fixture_active': false,
      dynamicFlag: false,
    });
  });

  it('调用方保留名的未接纳声明不得在 owner 撤销后残留', () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/conflicting', version: '1.0.0', generation: 1 };
    const revoke = registry.register(plugin, 'prompt', 'conflicting', {
      dir: '/fixture/conflicting',
      flagNames: ['platformFlag'],
    });
    const reserved = Object.freeze({ platformFlag: false });
    const host = { pluginContributions: registry } as unknown as ToposHost;
    installPluginCatalog(
      host,
      syntheticPluginCatalog([syntheticPluginManifest({ id: plugin.id, key: 'conflicting' })]),
    );

    expect(() => catalogPluginPromptsOf(host, undefined, undefined, undefined, reserved)).toThrow(
      expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' }),
    );
    revoke();

    expect(
      catalogPluginPromptsOf(host, new Set(), undefined, undefined, reserved).flags,
    ).not.toHaveProperty('platformFlag');
  });

  it('catalog 不可用 owner 的非法声明不影响活动 owner', () => {
    const host = hostOf(
      [{ id: '@fixture/active' }, { id: '@fixture/disabled', state: 'disabled' }],
      [
        {
          pluginId: '@fixture/active',
          id: 'active',
          value: { dir: '/fixture/active', flagNames: ['dynamicFlag'] },
        },
        {
          pluginId: '@fixture/disabled',
          id: 'disabled',
          value: { dir: '/fixture/disabled', flagNames: null },
        },
      ],
    );

    expect(catalogPluginPromptsOf(host).flags.dynamicFlag).toBe(false);
  });

  it('目录已加载后不允许新 owner 接管旧动态标志', () => {
    const registry = createPluginContributionRegistry();
    const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
    const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };
    const revoke = registry.register(first, 'prompt', 'first', {
      dir: '/fixture/first',
      flagNames: ['dynamicFlag'],
    });
    const host = { pluginContributions: registry } as unknown as ToposHost;
    installPluginCatalog(
      host,
      syntheticPluginCatalog([
        syntheticPluginManifest({ id: first.id, key: 'first' }),
        syntheticPluginManifest({ id: second.id, key: 'second' }),
      ]),
    );
    catalogPluginPromptsOf(host);
    revoke();
    registry.register(second, 'prompt', 'second', {
      dir: '/fixture/second',
      flagNames: ['dynamicFlag'],
    });

    expect(() => catalogPluginPromptsOf(host)).toThrow(
      expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' }),
    );
  });

  it('目录已加载后不允许新 owner 的合成标志接管旧动态标志', () => {
    const registry = createPluginContributionRegistry();
    const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
    const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };
    const revoke = registry.register(first, 'prompt', 'first', {
      dir: '/fixture/first',
      flagNames: ['plugin.fixture_second'],
    });
    const host = { pluginContributions: registry } as unknown as ToposHost;
    installPluginCatalog(
      host,
      syntheticPluginCatalog([
        syntheticPluginManifest({ id: first.id, key: 'first' }),
        syntheticPluginManifest({ id: second.id, key: 'second' }),
      ]),
    );
    catalogPluginPromptsOf(host);
    revoke();
    registry.register(second, 'prompt', 'second', { dir: '/fixture/second' });

    expect(() => catalogPluginPromptsOf(host)).toThrow(
      expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' }),
    );
  });

  it('标志名碰撞时两个插件都拒收，不让目录枚举顺序决定赢家', () => {
    const host = hostOf(
      [{ id: '@acme/thing' }, { id: 'acme-thing' }],
      [
        { pluginId: '@acme/thing', id: 'scoped', value: { dir: '/fixture/scoped' } },
        { pluginId: 'acme-thing', id: 'plain', value: { dir: '/fixture/plain' } },
      ],
    );

    expect(catalogPluginPromptsOf(host)).toEqual({
      dirs: [],
      flags: { 'plugin.acme_thing': false },
    });
  });

  it('歧义合成标志不锁定伪 owner，撤销一方后剩余 owner 可被接纳', () => {
    const registry = createPluginContributionRegistry();
    const scoped = { id: '@acme/thing', version: '1.0.0', generation: 1 };
    const plain = { id: 'acme-thing', version: '1.0.0', generation: 1 };
    registry.register(scoped, 'prompt', 'scoped', { dir: '/fixture/scoped' });
    const revokePlain = registry.register(plain, 'prompt', 'plain', {
      dir: '/fixture/plain',
    });
    const host = { pluginContributions: registry } as unknown as ToposHost;
    installPluginCatalog(
      host,
      syntheticPluginCatalog([
        syntheticPluginManifest({ id: scoped.id, key: 'scoped' }),
        syntheticPluginManifest({ id: plain.id, key: 'plain' }),
      ]),
    );

    expect(catalogPluginPromptsOf(host).dirs).toEqual([]);
    revokePlain();

    expect(catalogPluginPromptsOf(host).dirs).toEqual([
      {
        dir: '/fixture/scoped',
        origin: { kind: 'plugin', plugin: scoped.id },
      },
    ]);
  });
});
