import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { resolveEnabledPlugins } from '@/enabled-plugin-set.js';
import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

function manifest(
  id: string,
  dependencies: ToposPluginManifest['capability']['dependencies'] = [],
): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id.slice('@fixture/'.length),
      title: id,
      description: id,
      defaultEnabled: true,
      dependencies,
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
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

function entry(
  value: ToposPluginManifest,
  state: PluginRuntimeCatalogEntry['state'] = 'active',
): PluginRuntimeCatalogEntry {
  return {
    manifest: value,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: `/fixture/${value.id.slice('@fixture/'.length)}`,
    digest: `sha256:${value.id}`,
    state,
  };
}

function hostWith(catalog: readonly PluginRuntimeCatalogEntry[]): ToposHost {
  const host = {} as ToposHost;
  installPluginCatalog(host, catalog);
  return host;
}

describe('启用插件集合', () => {
  it('依赖能力被停用时递归剔除所有 required 消费方，optional 消费方保持启用', () => {
    const base = manifest('@fixture/base');
    const middle = manifest('@fixture/middle', [{ id: base.id, range: '^1.0.0', required: true }]);
    const leaf = manifest('@fixture/leaf', [{ id: middle.id, range: '^1.0.0', required: true }]);
    const optional = manifest('@fixture/optional', [
      { id: base.id, range: '^1.0.0', required: false },
    ]);
    const independent = manifest('@fixture/independent');
    const host = hostWith([base, middle, leaf, optional, independent].map((one) => entry(one)));

    const resolution = resolveEnabledPlugins(
      host,
      new Set(['middle', 'leaf', 'optional', 'independent']),
    );

    expect([...resolution.requested].sort()).toEqual(['@fixture/independent', '@fixture/optional']);
    expect([...resolution.runnable].sort()).toEqual(['@fixture/independent', '@fixture/optional']);
  });

  it('保留待激活的 requested 闭包，但 runnable 递归剔除尚未运行的 required 依赖', () => {
    const base = manifest('@fixture/base');
    const middle = manifest('@fixture/middle', [{ id: base.id, range: '^1.0.0', required: true }]);
    const leaf = manifest('@fixture/leaf', [{ id: middle.id, range: '^1.0.0', required: true }]);
    const host = hostWith([entry(base, 'disabled'), entry(middle), entry(leaf)]);

    const resolution = resolveEnabledPlugins(host, new Set(['base', 'middle', 'leaf']));

    expect([...resolution.requested].sort()).toEqual([
      '@fixture/base',
      '@fixture/leaf',
      '@fixture/middle',
    ]);
    expect([...resolution.runnable]).toEqual([]);
  });
});
