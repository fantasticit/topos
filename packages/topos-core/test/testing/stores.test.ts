import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createLocalDocStore as productionDocStore } from '@/store/index';
import { createNodePathResolver as productionResolver } from '@/node/path-resolver';
import {
  createLocalBlobStore,
  createLocalDocStore,
  createLocalEventStore,
  createNodePathResolver,
  createNodeProcessRunner,
  createNodePromptFileSystem,
  createNodeWorkspaceFs,
  dropHome,
  makeHome,
  memoryDocStore,
  stubBlobStore,
  stubEventStore,
} from '@/testing/index';

describe('临时 home', () => {
  it('makeHome 建出带标签的真目录，dropHome 删干净', async () => {
    const home = await makeHome('probe');

    expect(path.basename(home)).toContain('topos-probe-');
    await expect(readFile(path.join(home, 'x'))).rejects.toThrow();

    await dropHome(home);
    await expect(readFile(home)).rejects.toThrow();
  });
});

describe('memoryDocStore', () => {
  it('读写删与存在性；Windows 分隔符归一', async () => {
    const store = memoryDocStore();

    expect(await store.read('a/b')).toBeNull();
    await store.write('a\\b', 'v');

    expect(await store.read('a/b')).toBe('v');
    expect(await store.exists('a/b')).toBe(true);
    expect(await store.delete('a/b')).toBe(true);
    expect(await store.delete('a/b')).toBe(false);
  });

  it('list 按前缀过滤并排序，前缀按目录边界匹配', async () => {
    const store = memoryDocStore();
    await store.write('d/2', '');
    await store.write('d/1', '');
    await store.write('dd/1', '');

    expect(await store.list('d')).toEqual(['d/1', 'd/2']);
    expect(await store.list()).toEqual(['d/1', 'd/2', 'dd/1']);
  });
});

describe('桩存储', () => {
  it('stubBlobStore 占位不存东西；stubEventStore 是空流', async () => {
    expect(await stubBlobStore().stat('x' as never)).toBeUndefined();
    expect((await stubBlobStore().put(new Uint8Array([1]))).bytes).toBe(0);

    const events = stubEventStore();
    expect(await events.lastSeq('s')).toBe(0);
    expect(await events.segments('s')).toEqual([]);
    const seen: unknown[] = [];
    for await (const item of events.read('s')) {
      seen.push(item);
    }
    expect(seen).toEqual([]);
  });
});

describe('真实本地接缝工厂的再导出', () => {
  it('与产线实现是同一个函数，不是拷贝', () => {
    expect(createLocalDocStore).toBe(productionDocStore);
    expect(createNodePathResolver).toBe(productionResolver);
  });

  it('造出来的是真能读写的实现', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-testing-'));
    try {
      const docs = createLocalDocStore({ root: path.join(root, 'docs') });
      await docs.write('k', 'v');
      expect(await docs.read('k')).toBe('v');

      const blobs = createLocalBlobStore({ root: path.join(root, 'blobs') });
      const put = await blobs.put(new TextEncoder().encode('abc'));
      expect(new TextDecoder().decode(await blobs.get(put.locator))).toBe('abc');

      const events = createLocalEventStore<{ n: number }>({ root: path.join(root, 'log') });
      await events.append('s1', [{ n: 1 }]);
      expect(await events.lastSeq('s1')).toBe(1);

      for (const factory of [
        createNodePathResolver,
        createNodeProcessRunner,
        createNodePromptFileSystem,
        createNodeWorkspaceFs,
      ]) {
        expect(factory()).toBeTypeOf('object');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
