import { describe, expect, it } from 'vitest';

import {
  catalogInspectorSurfaces,
  pluginCatalogRowsOf,
} from '@/features/capabilities/data/plugin-catalog.js';

function row(id: string, state: string, surfaces: readonly unknown[], topics?: unknown) {
  return {
    id,
    version: '1.0.0',
    digest: `sha256:${id}`,
    source: 'bundled',
    state,
    capability: { title: id, description: '合成插件夹具。', icon: null },
    ...(topics === undefined ? {} : { topics }),
    surfaces,
  };
}

const SECTION = {
  id: 'fixture-section',
  title: '夹具分区',
  icon: 'list',
  slot: 'conversation-inspector',
  layout: 'inline',
  lifecycle: 'runtime',
  order: 150,
  visibleWhen: 'when-active',
};

describe('目录里的会话检视分区', () => {
  it('分区带上排序键、占位判据与所属插件声明的主题', () => {
    const rows = pluginCatalogRowsOf([
      row('@fixture/section-owner', 'active', [SECTION], ['fixture.updates', 7]),
    ]);

    expect(catalogInspectorSurfaces(rows)).toEqual([
      expect.objectContaining({
        pluginId: '@fixture/section-owner',
        pluginState: 'active',
        id: 'fixture-section',
        slot: 'conversation-inspector',
        order: 150,
        visibleWhen: 'when-active',
        topics: ['fixture.updates'],
      }),
    ]);
  });

  it('分区只带所属插件自己的主题，别的插件声明的主题不串进来', () => {
    const rows = pluginCatalogRowsOf([
      row('@fixture/section-owner', 'active', [SECTION], ['fixture.updates']),
      row('@fixture/other-owner', 'active', [{ ...SECTION, id: 'other' }], ['fixture.foreign']),
    ]);

    expect(catalogInspectorSurfaces(rows).map((surface) => [surface.id, surface.topics])).toEqual([
      ['fixture-section', ['fixture.updates']],
      ['other', ['fixture.foreign']],
    ]);
  });

  it('停用插件的分区仍列出（供停用脚注取标题），并保留其状态', () => {
    const rows = pluginCatalogRowsOf([row('@fixture/section-owner', 'disabled', [SECTION])]);

    expect(catalogInspectorSurfaces(rows)).toEqual([
      expect.objectContaining({ pluginState: 'disabled', topics: [] }),
    ]);
  });

  it('排序键或占位判据缺失、越界的分区整条丢弃，不猜缺省值', () => {
    const rows = pluginCatalogRowsOf([
      row('@fixture/section-owner', 'active', [
        { ...SECTION, id: 'no-order', order: undefined },
        { ...SECTION, id: 'negative', order: -1 },
        { ...SECTION, id: 'bad-visibility', visibleWhen: 'sometimes' },
        { ...SECTION, id: 'kept', visibleWhen: 'always', order: 0 },
      ]),
    ]);

    expect(catalogInspectorSurfaces(rows).map((surface) => surface.id)).toEqual(['kept']);
  });
});
