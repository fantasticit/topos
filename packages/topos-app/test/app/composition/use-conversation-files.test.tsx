/**
 * 对话里打开文件按 owner 路由（U15，硬切 C3c 收口 C3b「取内容 / 缩略图按裸 id」）。
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useConversationFiles } from '@/app/composition/use-conversation-files.js';
import type { GuiRow } from '@/features/conversation/model/index.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';

function sourceRow(id: string) {
  return {
    id,
    version: '1.0.0',
    digest: `sha256:${id}`,
    source: 'bundled',
    state: 'active',
    capability: { title: id, description: id, icon: null },
    controls: ['files.list', 'files.read', 'files.thumbnail'],
    surfaces: [],
    fileSources: [
      {
        id: 'files',
        title: '文件',
        list: 'files.list',
        read: 'files.read',
        thumbnail: 'files.thumbnail',
      },
    ],
  };
}

function fileRow(owner: string, id: string): GuiRow {
  return {
    id: `file::${owner}::${id}`,
    kind: 'file',
    seq: 1,
    frozen: true,
    fileId: id,
    pluginOwner: owner,
  };
}

const CATALOG = pluginCatalogRowsOf([sourceRow('@a/files'), sourceRow('@b/files')]);

function ports(rows: readonly GuiRow[]) {
  const call = vi.fn(async () => ({ mediaType: 'text/plain', bytes: 'aGk=' }));
  const bridge = { call } as never;
  const { result } = renderHook(() =>
    useConversationFiles({ bridge, catalog: CATALOG, files: [], rows }),
  );
  return { call, current: result.current };
}

describe('对话里的文件按 owner 取', () => {
  it('转录里属于 B 的文件只问 B 的来源', async () => {
    const { call, current } = ports([fileRow('@b/files', 'x')]);

    expect(await current.retrieve('x')).toEqual({ mediaType: 'text/plain', bytes: 'aGk=' });
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@b/files',
      method: 'files.read',
      params: { id: 'x' },
    });
  });

  it('没见过的裸标识与两个 owner 撞号的标识一律不取、不问任何来源', async () => {
    const { call, current } = ports([fileRow('@a/files', 'dup'), fileRow('@b/files', 'dup')]);

    expect(await current.retrieve('never-seen')).toBeUndefined();
    expect(await current.retrieve('dup')).toBeUndefined();
    expect(await current.thumbnail('dup')).toEqual({ state: 'none' });
    expect(call).not.toHaveBeenCalled();
  });
});
