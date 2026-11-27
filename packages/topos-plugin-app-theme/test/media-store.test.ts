import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { createMediaLibrary } from '@/media-store.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==',
  'base64',
);
async function* source(bytes = png) {
  yield bytes;
}

describe('主题媒体事务', () => {
  it('视频与自动封面同一次发布，索引失败两者均不可见且孤儿可回收', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-media-atomic-'));
    const runtime = createProcessContext({ home, homedir: home });
    const dir = runtime.layout.user('u1').dataDir('themes');
    const docs = runtime.storage.createDocStore(path.join(dir, 'media'));
    const broken = createMediaLibrary(dir, {
      ...docs,
      write: async () => {
        throw new Error('disk');
      },
    });
    const library = createMediaLibrary(dir, docs);
    const video = Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 109, 112, 52, 50]);
    try {
      await expect(broken.import(source(video), '视频', { posterBytes: png })).rejects.toThrow(
        'disk',
      );
      expect((await library.read()).assets).toHaveLength(0);
      await library.recover();
      expect(await readdir(path.join(dir, 'media', 'objects'))).toEqual([]);
      const asset = await library.import(source(video), '视频', { posterBytes: png });
      expect((await library.read()).assets).toHaveLength(2);
      expect((await library.read()).assets.find((item) => item.id === asset.posterId)?.kind).toBe(
        'image',
      );
    } finally {
      await runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
  it('视频必须引用真实封面，恢复回收孤儿而不删除未知文件，损坏索引不覆盖', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-media-'));
    const runtime = createProcessContext({ home, homedir: home });
    const dir = runtime.layout.user('u1').dataDir('themes');
    const docs = runtime.storage.createDocStore(path.join(dir, 'media'));
    const library = createMediaLibrary(dir, docs);
    try {
      const video = Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 109, 112, 52, 50]);
      await expect(library.import(source(video), '视频')).rejects.toThrow('MEDIA_POSTER_REQUIRED');
      const poster = await library.import(source(), '封面');
      expect(poster.mimeType).toBe('image/png');
      const asset = await library.import(source(video), '视频', { posterId: poster.id });
      await expect(library.remove(poster.id)).rejects.toThrow('MEDIA_IN_USE');
      await library.select(asset.id, 'dynamic');
      const root = path.join(dir, 'media', 'objects');
      const orphan = `${'0'.repeat(64)}.png`;
      await writeFile(path.join(root, orphan), png);
      await writeFile(path.join(root, '用户文件.txt'), '保留');
      await library.recover();
      expect(await readdir(root)).not.toContain(orphan);
      expect(await readFile(path.join(root, '用户文件.txt'), 'utf8')).toBe('保留');
      await writeFile(path.join(root, poster.id + poster.extension), Buffer.from('changed'));
      await expect(library.readBytes(poster.id)).rejects.toThrow('MEDIA_CONTENT_CHANGED');
      await docs.write('index.json', '{');
      await expect(library.recover()).rejects.toThrow();
      expect(await docs.read('index.json')).toBe('{');
    } finally {
      await runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
  it('导入与选择持久化，取消保留旧选择，引用中的资源不能移除', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-media-'));
    const runtime = createProcessContext({ home, homedir: home });
    const dir = runtime.layout.user('u1').dataDir('themes');
    const library = createMediaLibrary(
      dir,
      runtime.storage.createDocStore(path.join(dir, 'media')),
    );
    try {
      const asset = await library.import(source(), '图片');
      expect([...(await library.readBytes(asset.id))]).toEqual([...png]);
      await library.select(asset.id);
      expect((await library.read()).selectedId).toBe(asset.id);
      const hold = library.retain(asset.id);
      await expect(library.remove(asset.id)).rejects.toThrow('MEDIA_IN_USE');
      hold();
      const abort = new AbortController();
      const cancelled = async function* () {
        yield png;
        abort.abort();
        yield png;
      };
      await expect(
        library.import(cancelled(), '未完成', { signal: abort.signal }),
      ).rejects.toThrow();
      expect((await library.read()).assets).toHaveLength(1);
      expect((await library.read()).selectedId).toBe(asset.id);
      const again = createMediaLibrary(
        dir,
        runtime.storage.createDocStore(path.join(dir, 'media')),
      );
      expect(await again.read()).toEqual(await library.read());
      await library.remove(asset.id);
      expect((await library.read()).selectedId).toBe(null);
    } finally {
      await runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});

it('退役随包壁纸回退为无背景，保留用户媒体与其他偏好', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-media-retired-'));
  const runtime = createProcessContext({ home, homedir: home });
  const dir = runtime.layout.user('u1').dataDir('themes');
  const docs = runtime.storage.createDocStore(path.join(dir, 'media'));
  const library = createMediaLibrary(dir, docs);
  try {
    const asset = await library.import(source(), '自定义图片');
    const index = await library.read();
    await docs.write('index.json', JSON.stringify({ ...index, selectedId: 'bundled:night' }));
    const restored = await library.read();
    expect(restored.selectedId).toBeNull();
    expect(restored.selectionMode).toBe('override');
    expect(restored.assets).toEqual([asset]);
    expect(restored.composition).toEqual(index.composition);
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
