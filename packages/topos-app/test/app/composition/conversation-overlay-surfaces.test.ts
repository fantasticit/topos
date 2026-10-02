import { describe, expect, it } from 'vitest';

import { conversationOverlaySurfaces } from '@/app/composition/use-root-derivations.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/plugin-catalog.js';

const catalog: readonly PluginCatalogRow[] = [
  {
    id: '@fixture/plugin',
    version: '1.0.0',
    digest: 'sha256:fixture',
    source: 'bundled',
    state: 'active',
    capability: {
      title: '夹具插件',
      description: '用于验证覆盖层筛选。',
      icon: { kind: 'symbol', name: 'puzzle' },
    },
    surfaces: [
      {
        pluginId: '@fixture/plugin',
        pluginState: 'active',
        id: 'always',
        title: '全部会话',
        icon: 'puzzle',
        slot: 'conversation-overlay',
        layout: 'panel',
        lifecycle: 'runtime',
        conversationVisibility: 'all',
      },
      {
        pluginId: '@fixture/plugin',
        pluginState: 'active',
        id: 'pinned',
        title: '置顶会话',
        icon: 'puzzle',
        slot: 'conversation-overlay',
        layout: 'panel',
        lifecycle: 'runtime',
        conversationVisibility: 'pinned',
      },
    ],
  },
];

describe('会话插件覆盖层', () => {
  it('普通会话不装载只对置顶会话声明的表面', () => {
    expect(conversationOverlaySurfaces(catalog, false).map((surface) => surface.id)).toEqual([
      'always',
    ]);
  });

  it('置顶会话同时装载通用表面与置顶专属表面', () => {
    expect(conversationOverlaySurfaces(catalog, true).map((surface) => surface.id)).toEqual([
      'always',
      'pinned',
    ]);
  });
});
