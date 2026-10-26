/**
 * 对话里打开文件按 owner 路由（U15，硬切 C3c 收口 C3b「取内容 / 缩略图按裸 id」）。
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  fileSourceRouteOf,
  useConversationFiles,
} from '@/app/composition/use-conversation-files.js';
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

const CATALOG = pluginCatalogRowsOf([
  sourceRow('@a/files'),
  {
    ...sourceRow('@b/files'),
    fileSources: [{ ...sourceRow('@b/files').fileSources[0]!, originalDownload: true }],
  },
]);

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

  it('下载派生预览的原件时仍按 owner 取，并显式要求原件', async () => {
    const { call, current } = ports([fileRow('@b/files', 'x')]);
    expect(current.canDownloadOriginal('@b/files')).toBe(true);
    expect(current.canDownloadOriginal('@a/files')).toBe(false);
    await current.readOriginal({ owner: '@b/files', id: 'x' });
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@b/files',
      method: 'files.read',
      params: { id: 'x', original: true },
    });
  });

  it('原件能力与实际取件选择同一份来源', () => {
    const source = sourceRow('@a/files');
    const catalog = pluginCatalogRowsOf([
      {
        ...source,
        fileSources: [
          source.fileSources[0]!,
          { ...source.fileSources[0]!, id: 'secondary', originalDownload: true },
        ],
      },
    ]);
    const { result } = renderHook(() =>
      useConversationFiles({ bridge: { call: vi.fn() } as never, catalog, files: [], rows: [] }),
    );
    expect(result.current.canDownloadOriginal('@a/files')).toBe(false);
  });

  it('没见过的裸标识与两个 owner 撞号的标识一律不取、不问任何来源', async () => {
    const { call, current } = ports([fileRow('@a/files', 'dup'), fileRow('@b/files', 'dup')]);

    expect(await current.retrieve('never-seen')).toBeUndefined();
    expect(await current.retrieve('dup')).toBeUndefined();
    expect(await current.thumbnail('dup')).toEqual({ state: 'none' });
    expect(call).not.toHaveBeenCalled();
  });
});

describe('「在……中查看」只打开来源所属插件声明、此刻在运行的 route 槽界面', () => {
  const route = (id: string) => ({
    id,
    title: '示例页',
    icon: 'books',
    slot: 'route',
    layout: 'page',
    lifecycle: 'runtime',
  });
  const plugin = (id: string, state: string, surfaces: unknown[], surface: string) => ({
    ...sourceRow(id),
    state,
    surfaces,
    fileSources: [{ ...sourceRow(id).fileSources[0], surface }],
  });

  it('声明了且在运行即落到它的路由', () => {
    expect(
      fileSourceRouteOf(
        pluginCatalogRowsOf([plugin('@a/files', 'active', [route('files-page')], 'files-page')]),
      ),
    ).toBe('files-page');
  });

  it('指向别家插件的界面、未声明的界面或停用插件的界面一律不开', () => {
    expect(
      fileSourceRouteOf(
        pluginCatalogRowsOf([
          plugin('@a/files', 'active', [], 'other-page'),
          { ...sourceRow('@b/pages'), fileSources: [], surfaces: [route('other-page')] },
        ]),
      ),
    ).toBeUndefined();
    expect(
      fileSourceRouteOf(
        pluginCatalogRowsOf([plugin('@a/files', 'disabled', [route('files-page')], 'files-page')]),
      ),
    ).toBeUndefined();
  });

  it('判路由时只认同一插件的界面（目录解码之外的第二道闸）', () => {
    const [owner, other] = pluginCatalogRowsOf([
      plugin('@a/files', 'active', [route('files-page')], 'files-page'),
      { ...sourceRow('@b/pages'), fileSources: [], surfaces: [route('other-page')] },
    ]);
    const forged = {
      ...owner!,
      fileSources: [{ ...owner!.fileSources![0]!, surface: 'other-page' }],
    };

    expect(fileSourceRouteOf([forged, other!])).toBeUndefined();
  });

  it('目录解码丢掉不是本插件 route 槽的来源界面', () => {
    const [row] = pluginCatalogRowsOf([
      plugin(
        '@a/files',
        'active',
        [{ ...route('settings-page'), slot: 'settings' }],
        'settings-page',
      ),
    ]);

    expect(row?.fileSources?.[0]?.surface).toBeUndefined();
  });
});
