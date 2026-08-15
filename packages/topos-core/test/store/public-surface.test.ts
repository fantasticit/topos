import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  StoreError,
  createLocalBlobStore,
  createLocalDocStore,
  createLocalEventStore,
  spillText,
} from '@/store';

/**
 * 接缝的公开面：调用方只该从 `@/store` 拿工厂与类型，不该深入 `local/`。
 * 桶文件漏导出会让"换实现只换工厂"的承诺当场作废，这里用一条端到端路径把它焊死。
 */
let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-store-surface-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('store 公开面', () => {
  it('只经桶文件即可完成"落盘 → 溢出 → 回读"的完整链路', async () => {
    const events = createLocalEventStore<{ text: string }>({ root: path.join(root, 'streams') });
    const blobs = createLocalBlobStore({ root: path.join(root, 'blobs') });

    const range = await events.append('s1', [{ text: 'a' }, { text: 'b' }]);
    const spilled = await spillText(blobs, 'y'.repeat(300), { limit: 10 });

    expect(range).toEqual({ from: 1, to: 2 });
    expect(spilled.truncated).toBe(true);
    if (spilled.truncated) {
      expect(new TextDecoder().decode(await blobs.get(spilled.locator))).toBe('y'.repeat(300));
    }
    await expect(events.lastSeq('')).rejects.toBeInstanceOf(StoreError);
  });

  it('三个面都在桶文件上：事件流、对象、具名文档各自可用', async () => {
    const docs = createLocalDocStore({ root: path.join(root, 'docs') });

    await docs.write('users/u1/profile.json', '{"uid":"u1"}');

    expect(await docs.read('users/u1/profile.json')).toBe('{"uid":"u1"}');
    await expect(docs.read('../escape.json')).rejects.toBeInstanceOf(StoreError);
  });
});
