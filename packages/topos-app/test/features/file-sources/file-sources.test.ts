/**
 * 通用文件来源（U15，design §23.19）：来源从目录来、条目宽进、一切调用带着 owner。
 */
import { describe, expect, it, vi } from 'vitest';

import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import {
  explainFile,
  fileSourcesOf,
  listFiles,
  readFile,
  revealFile,
  thumbnailOfFile,
} from '@/features/file-sources/index.js';

function catalogRow(id: string, state: string, fileSources: unknown, controls: string[]) {
  return {
    id,
    version: '1.0.0',
    digest: `sha256:${id}`,
    source: 'bundled',
    state,
    capability: { title: id, description: id, icon: null },
    controls,
    surfaces: [],
    fileSources,
  };
}

const CONTROLS = ['files.list', 'files.read', 'files.thumb', 'files.why', 'files.show'];
const FULL = {
  id: 'files',
  title: '示例文件',
  list: 'files.list',
  read: 'files.read',
  thumbnail: 'files.thumb',
  explain: 'files.why',
  reveal: 'files.show',
};

function sourcesFor(...rows: unknown[]) {
  return fileSourcesOf(pluginCatalogRowsOf(rows));
}

describe('文件来源从目录来', () => {
  it('只认运行中插件、方法必须是该插件自己的 control，按 (owner, id) 排序', () => {
    const sources = sourcesFor(
      catalogRow('@z/one', 'active', [FULL], CONTROLS),
      catalogRow(
        '@a/two',
        'degraded',
        [
          { ...FULL, id: 'b' },
          { ...FULL, id: 'a' },
        ],
        CONTROLS,
      ),
      catalogRow('@m/off', 'disabled', [FULL], CONTROLS),
      catalogRow('@m/borrow', 'active', [{ ...FULL, read: 'other.read' }], CONTROLS),
      catalogRow('@m/partial', 'active', [{ ...FULL, reveal: 'other.show' }], CONTROLS),
    );

    expect(sources.map((one) => `${one.owner}:${one.id}`)).toEqual([
      '@a/two:a',
      '@a/two:b',
      '@m/partial:files',
      '@z/one:files',
    ]);
    expect(sources.find((one) => one.owner === '@m/partial')?.reveal).toBeUndefined();
  });
});

describe('调用一律带着 owner', () => {
  const sources = sourcesFor(
    catalogRow('@a/files', 'active', [FULL], CONTROLS),
    catalogRow('@b/files', 'active', [{ ...FULL, thumbnail: undefined }], CONTROLS),
  );

  it('列举逐个来源问、条目宽进、上限与未回件数，一份失败不连累别的', async () => {
    const call = vi.fn(async (_method: string, params?: Record<string, unknown>) => {
      if (params?.pluginId === '@b/files') {
        throw new Error('down');
      }
      return {
        total: 5,
        items: [
          { id: 'f1', name: 'a.md', bytes: 3, updatedAt: 9, extra: 'x', removed: true },
          { id: 'f2', name: 'b.md', bytes: -1, mediaType: 7 },
          { name: '缺标识' },
          { id: 'f3', name: 'c.md' },
        ],
      };
    });

    const page = await listFiles({ call }, sources, { sessionId: 's1', limit: 2 });

    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@a/files',
      method: 'files.list',
      params: { sessionId: 's1', limit: 2 },
    });
    expect(page).toEqual({
      entries: [
        {
          owner: '@a/files',
          source: 'files',
          id: 'f1',
          name: 'a.md',
          bytes: 3,
          updatedAt: 9,
          removed: true,
        },
        { owner: '@a/files', source: 'files', id: 'f2', name: 'b.md', updatedAt: 0 },
      ],
      omitted: 3,
    });
    await expect(
      listFiles({ call: async () => Promise.reject(new Error('x')) }, sources, { limit: 1 }),
    ).rejects.toThrow();
  });

  it('取内容 / 缩略图 / 说明 / 定位只问 owner 登记的那份来源；没有 owner 的来源一律不取', async () => {
    const call = vi.fn(async (_method: string, params?: Record<string, unknown>) => {
      const method = params?.method;
      if (method === 'files.read') {
        return { mediaType: 'text/plain', bytes: 'aGk=' };
      }
      if (method === 'files.thumb') {
        return { state: 'unavailable' };
      }
      if (method === 'files.why') {
        return { state: 'removed', text: '内容已移除。', name: 'a.md' };
      }
      return { ok: true };
    });
    const bridge = { call };

    expect(
      await readFile(bridge, sources, { owner: '@b/files', id: 'f1', workspaceId: 'w' }),
    ).toEqual({
      mediaType: 'text/plain',
      bytes: 'aGk=',
    });
    expect(call).toHaveBeenLastCalledWith('plugin.call', {
      pluginId: '@b/files',
      method: 'files.read',
      params: { id: 'f1', workspaceId: 'w' },
    });
    expect(await readFile(bridge, sources, { owner: '@c/unknown', id: 'f1' })).toBeUndefined();
    expect(await thumbnailOfFile(bridge, sources, { owner: '@b/files', id: 'f1' })).toEqual({
      state: 'none',
    });
    expect(await thumbnailOfFile(bridge, sources, { owner: '@a/files', id: 'f1' })).toEqual({
      state: 'unavailable',
    });
    expect(await explainFile(bridge, sources, { owner: '@a/files', id: 'f1' })).toEqual({
      id: 'f1',
      kind: 'removed',
      text: '内容已移除。',
      name: 'a.md',
    });
    await revealFile(bridge, sources, { owner: '@a/files', id: 'f1' });
    expect(call).toHaveBeenLastCalledWith('plugin.call', {
      pluginId: '@a/files',
      method: 'files.show',
      params: { id: 'f1' },
    });
    await expect(revealFile(bridge, sources, { owner: '@c/unknown', id: 'f1' })).rejects.toThrow();
    expect(call.mock.calls.every(([, params]) => params?.pluginId !== '@c/unknown')).toBe(true);
  });
});
