import { describe, expect, it } from 'vitest';

import {
  createPreviewPluginFixture,
  PREVIEW_FILE_OWNER,
} from '@/../gallery/preview-plugin-dispatch.js';

const ROWS = [
  { id: 'a1', name: 'notes.md', sessionId: 's1', workspaceId: 'w1', createdAt: 2 },
  { id: 'a2', name: 'chart.png', sessionId: 's2', workspaceId: 'w2', createdAt: 1 },
];

function fixture() {
  return createPreviewPluginFixture({
    pets: ['pet'],
    retrieve: { bytes: 'body' },
    thumbnail: { state: 'ready' },
    files: ROWS,
  });
}

describe('整壳预览的插件控制分派', () => {
  it('合成文件来源按会话 / 工作区 / 名称筛，并带总数', () => {
    const plugins = fixture();
    const list = (params: Record<string, unknown>) =>
      plugins.call({ pluginId: PREVIEW_FILE_OWNER, method: 'files.list', params });

    expect(list({ sessionId: 's1' })).toMatchObject({ total: 1, items: [{ id: 'a1' }] });
    expect(list({ workspaceId: 'w2' })).toMatchObject({ total: 1, items: [{ id: 'a2' }] });
    expect(list({ query: 'CHART' })).toMatchObject({ total: 1, items: [{ id: 'a2' }] });
  });

  it('错误 owner、未声明方法与畸形信封一律拒绝', () => {
    const rejected = [
      { pluginId: 'fixture.desktop-pet', method: 'files.read' },
      { pluginId: PREVIEW_FILE_OWNER, method: 'files.unknown' },
      undefined,
    ];
    for (const call of rejected) {
      expect(() => fixture().call(call)).toThrow('拒绝未声明的预览插件控制调用');
    }
  });
});
