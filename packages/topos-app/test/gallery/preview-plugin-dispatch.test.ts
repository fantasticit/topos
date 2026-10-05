import { describe, expect, it } from 'vitest';

import {
  createPreviewPluginFixture,
  PREVIEW_ARTIFACT_CONTROLS,
} from '@/../gallery/preview-plugin-dispatch.js';

function fixture() {
  return createPreviewPluginFixture({
    pets: ['pet'],
    search: ['here'],
    searchAll: ['all'],
    retrieve: { bytes: 'body' },
    thumbnail: { state: 'ready' },
    contextUsage: { estimatedTokens: 58_000 },
  });
}

describe('整壳预览的插件控制分派', () => {
  it('Artifact 的八个操作由目录中的唯一 owner 声明', () => {
    expect(PREVIEW_ARTIFACT_CONTROLS).toEqual([
      'library.search',
      'library.search-all',
      'library.reveal',
      'library.delete',
      'library.explain',
      'library.retrieve',
      'library.thumbnail',
      'library.attach',
    ]);
    for (const method of PREVIEW_ARTIFACT_CONTROLS) {
      const owners = fixture().catalog.filter((plugin) =>
        plugin.controls.some((control) => control === method),
      );
      expect(owners).toHaveLength(1);
      expect(owners[0]?.id).toBe('fixture.artifact');
    }
  });

  it('错误 owner、未声明方法与畸形信封一律拒绝', () => {
    const rejected = [
      { pluginId: 'fixture.desktop-pet', method: 'library.retrieve' },
      { pluginId: 'fixture.artifact', method: 'library.unknown' },
      undefined,
    ];
    for (const call of rejected) {
      expect(() => fixture().call(call)).toThrow('拒绝未声明的预览插件控制调用');
    }
  });

  it('上下文用量由目录中的中性 owner 声明并经通用 control 返回', () => {
    const plugins = fixture();
    const owners = plugins.catalog.filter((plugin) =>
      plugin.controls.some((control) => control === 'context.usage'),
    );

    expect(owners.map((owner) => owner.id)).toEqual(['fixture.context']);
    expect(
      plugins.call({ pluginId: 'fixture.context', method: 'context.usage', params: {} }),
    ).toEqual({ estimatedTokens: 58_000 });
  });

  it('真实 fixture 的八个操作都可调用，添加到工作区带有可用路径', () => {
    const plugins = fixture();
    for (const method of PREVIEW_ARTIFACT_CONTROLS) {
      expect(() =>
        plugins.call({ pluginId: 'fixture.artifact', method, params: {} }),
      ).not.toThrow();
    }
    expect(
      plugins.call({ pluginId: 'fixture.artifact', method: 'library.attach', params: {} }),
    ).toEqual({ path: '.topos/artifacts/preview.md' });
  });
});
