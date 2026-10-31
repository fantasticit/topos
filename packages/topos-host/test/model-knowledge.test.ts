import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { builtinSnapshot } from '@topos/model-catalog';

import type { ToposHost } from '@/host.js';
import {
  enableModelKnowledgeUpdates,
  modelKnowledgeOf,
  type KnowledgeFetch,
} from '@/model-knowledge.js';

const RAW = JSON.stringify({
  openai: {
    models: {
      'fresh-model': {
        modalities: { input: ['text'], output: ['text'] },
        limit: { context: 4096, output: 1024 },
      },
    },
  },
});

let home: string;
const hostAt = (dir: string) => ({ process: { home: dir } }) as unknown as ToposHost;
const cacheDir = () => path.join(home, 'cache', 'model-catalog');

function storeWith(fetcher?: KnowledgeFetch) {
  const host = hostAt(home);
  if (fetcher !== undefined) {
    enableModelKnowledgeUpdates(host, fetcher);
  }
  return modelKnowledgeOf(host);
}

const ok = (headers: Record<string, string> = {}) => new Response(RAW, { status: 200, headers });

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'topos-knowledge-'));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2099-01-02T03:04:05Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(home, { recursive: true, force: true });
});

describe('资料库存储', () => {
  it('没有联网能力时只用内置快照，后台更新什么都不做', async () => {
    const store = storeWith();
    store.refreshInBackground();
    await store.idle();
    expect((await store.snapshot()).version).toBe(builtinSnapshot().version);
    await expect(readdir(path.join(home, 'cache'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('没有联网能力时立即更新明确失败', async () => {
    await expect(storeWith().refresh()).rejects.toMatchObject({
      code: 'MODEL_CATALOG_UPDATE_UNAVAILABLE',
    });
  });

  it('后台更新不阻塞：调用返回时下载还没结束，结束后新资料生效', async () => {
    let release: (response: Response) => void = () => undefined;
    const store = storeWith(() => new Promise((resolve) => (release = resolve)));
    store.refreshInBackground();
    expect((await store.snapshot()).version).toBe(builtinSnapshot().version);
    release(ok());
    await store.idle();
    await expect.poll(async () => (await store.snapshot()).version).toBe('2099-01-02');
    expect(Object.keys((await store.snapshot()).providers.openai?.models ?? {})).toEqual([
      'fresh-model',
    ]);
  });

  it('并发的后台更新只发一次请求', async () => {
    const fetcher = vi.fn<KnowledgeFetch>(async () => ok());
    const store = storeWith(fetcher);
    store.refreshInBackground();
    store.refreshInBackground();
    await store.idle();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('24 小时内不重复请求，超过后带 If-None-Match 再问', async () => {
    const fetcher = vi.fn<KnowledgeFetch>(async () => ok({ etag: '"v1"' }));
    const store = storeWith(fetcher);
    store.refreshInBackground();
    await store.idle();

    vi.setSystemTime(new Date('2099-01-02T23:00:00Z'));
    store.refreshInBackground();
    await store.idle();
    expect(fetcher).toHaveBeenCalledTimes(1);

    fetcher.mockImplementation(async () => new Response(null, { status: 304 }));
    vi.setSystemTime(new Date('2099-01-03T04:00:00Z'));
    store.refreshInBackground();
    await store.idle();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]?.[1].headers).toEqual({ 'if-none-match': '"v1"' });
  });

  it('304 时保留现有资料与更新时间', async () => {
    const fetcher = vi.fn<KnowledgeFetch>(async () => ok({ etag: '"v1"' }));
    const store = storeWith(fetcher);
    await store.refresh();
    fetcher.mockImplementation(async () => new Response(null, { status: 304 }));
    vi.setSystemTime(new Date('2099-02-01T00:00:00Z'));
    await store.refresh();
    expect(await store.status(true)).toEqual({
      version: '2099-01-02',
      updatedAt: '2099-01-02T03:04:05.000Z',
      autoUpdate: true,
    });
  });

  it('后台失败静默，保留现有资料，且不会每次读取都重撞', async () => {
    const fetcher = vi.fn<KnowledgeFetch>(async () => {
      throw new Error('offline');
    });
    const store = storeWith(fetcher);
    store.refreshInBackground();
    await store.idle();
    store.refreshInBackground();
    await store.idle();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await store.snapshot()).version).toBe(builtinSnapshot().version);
  });

  it.each([
    ['状态码不对', () => new Response('nope', { status: 500 })],
    ['不是 JSON', () => new Response('<html>', { status: 200 })],
    ['结构不对', () => new Response('{"error":"x"}', { status: 200 })],
    [
      '声明超限',
      () => new Response('{}', { status: 200, headers: { 'content-length': '99999999' } }),
    ],
  ])('立即更新失败时明确报错且资料不变：%s', async (_label, respond) => {
    const store = storeWith(async () => respond());
    await expect(store.refresh()).rejects.toMatchObject({ code: 'MODEL_CATALOG_UPDATE_FAILED' });
    expect((await store.snapshot()).version).toBe(builtinSnapshot().version);
  });

  it('实际读到的字节超限时中止，不信任声明的长度', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const store = storeWith(async () => new Response(stream, { status: 200 }));
    await expect(store.refresh()).rejects.toMatchObject({ code: 'MODEL_CATALOG_UPDATE_FAILED' });
    expect(sent).toBeLessThan(20);
  });

  it('下载的资料写到缓存目录，新实例读得回来', async () => {
    await storeWith(async () => ok({ etag: '"v1"' })).refresh();
    const reopened = modelKnowledgeOf(hostAt(home));
    expect((await reopened.snapshot()).version).toBe('2099-01-02');
    expect(JSON.parse(await readFile(path.join(cacheDir(), 'meta.json'), 'utf8'))).toMatchObject({
      etag: '"v1"',
    });
  });

  it('缓存损坏时回到内置快照', async () => {
    await mkdir(cacheDir(), { recursive: true });
    await writeFile(path.join(cacheDir(), 'snapshot.json'), '{broken');
    await writeFile(path.join(cacheDir(), 'meta.json'), '{}');
    expect((await storeWith().snapshot()).version).toBe(builtinSnapshot().version);
  });

  it('缓存比内置快照旧时用内置的，且不沿用旧 etag', async () => {
    await mkdir(cacheDir(), { recursive: true });
    await writeFile(
      path.join(cacheDir(), 'snapshot.json'),
      JSON.stringify({ ...builtinSnapshot(), version: '2000-01-01' }),
    );
    await writeFile(path.join(cacheDir(), 'meta.json'), JSON.stringify({ etag: '"old"' }));
    const fetcher = vi.fn<KnowledgeFetch>(async () => ok());
    const store = storeWith(fetcher);
    expect((await store.snapshot()).version).toBe(builtinSnapshot().version);
    await store.refresh();
    expect(fetcher.mock.calls[0]?.[1].headers).toEqual({});
  });
});
