/**
 * 视觉接缝：把一张图发给**用户指定的那个模型档案**。
 *
 * 三条纪律：
 *
 *  - **没配就没有接缝**（返回 `undefined`），装配层据此决定不装那个工具——装上等于给
 *    模型一条"问了必然失败"的路，而它会反复重试直到把步数耗光。
 *  - **不拿主力模型顶上**：那等于把用户没同意发出去的图发了出去。
 *  - **端点回了什么就说什么**：HTTP 挂了、回了个没有正文的壳，都要变成一句说得清的话，
 *    而不是一个空字符串——空串会让模型以为"这张图里没东西"。
 */
import { describe, expect, it } from 'vitest';

import { EMPTY_MODEL_DOC, selectVisionModel, upsertModelProfile } from '@topos/core';

import { visionSeamOf } from '@/vision.js';

const PROFILE = {
  id: 'v1',
  displayName: '视觉',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'qwen-vl',
  fillUsage: [],
};

function configured() {
  return selectVisionModel(upsertModelProfile(EMPTY_MODEL_DOC, PROFILE, 'sk-测试'), 'v1')!;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function fetchStub(reply: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(reply),
    } as unknown as Response;
  };
  return { calls, impl: impl as unknown as typeof fetch };
}

const ANSWER = { choices: [{ message: { content: '一张报错截图：ENOENT。' } }] };

describe('视觉接缝', () => {
  it('没配视觉档案就没有接缝', () => {
    expect(visionSeamOf(EMPTY_MODEL_DOC, fetchStub(ANSWER).impl)).toBeUndefined();
  });

  it('配了就发出去，回端点给的那段话', async () => {
    const stub = fetchStub(ANSWER);
    const seam = visionSeamOf(configured(), stub.impl);

    const text = await seam!.describe({ bytes: PNG, mediaType: 'image/png', question: '这是什么' });

    expect(text).toBe('一张报错截图：ENOENT。');
    expect(stub.calls[0]?.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
  });

  it('图按 data URL 带上，模型名与密钥取自那个档案', async () => {
    const stub = fetchStub(ANSWER);
    const seam = visionSeamOf(configured(), stub.impl);

    await seam!.describe({ bytes: PNG, mediaType: 'image/png' });

    const body = JSON.parse(String(stub.calls[0]?.init.body)) as {
      model: string;
      messages: Array<{ content: Array<Record<string, unknown>> }>;
    };
    expect(body.model).toBe('qwen-vl');
    const parts = body.messages[0]?.content ?? [];
    const image = parts.find((part) => part.type === 'image_url') as
      { image_url: { url: string } } | undefined;
    expect(image?.image_url.url.startsWith('data:image/png;base64,')).toBe(true);
    const headers = stub.calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-测试');
  });

  it('HTTP 失败要说得出是几，不许静默', async () => {
    const stub = fetchStub({ error: '没这个模型' }, 404);
    const seam = visionSeamOf(configured(), stub.impl);

    await expect(seam!.describe({ bytes: PNG, mediaType: 'image/png' })).rejects.toThrow(/404/);
  });

  it('回了个没有正文的壳也算失败——空串会让模型以为图里没东西', async () => {
    const stub = fetchStub({ choices: [{ message: {} }] });
    const seam = visionSeamOf(configured(), stub.impl);

    await expect(seam!.describe({ bytes: PNG, mediaType: 'image/png' })).rejects.toThrow();
  });
});

describe('指定视觉模型', () => {
  it('读回来的就是刚指定的那个', async () => {
    const { readVisionId, setVisionModel } = await import('@/vision.js');
    const docs = fakeDocs(upsertModelProfile(EMPTY_MODEL_DOC, PROFILE, 'sk'));

    expect(await readVisionId(docs)).toBeNull();
    await setVisionModel(docs, 'v1');

    expect(await readVisionId(docs)).toBe('v1');
  });

  it('指向不存在的档案要报错，不许悄悄写进去', async () => {
    const { setVisionModel } = await import('@/vision.js');
    const docs = fakeDocs(EMPTY_MODEL_DOC);

    await expect(setVisionModel(docs, '没有这个')).rejects.toThrow();
  });

  it('可以取消指定', async () => {
    const { readVisionId, setVisionModel } = await import('@/vision.js');
    const docs = fakeDocs(upsertModelProfile(EMPTY_MODEL_DOC, PROFILE, 'sk'));
    await setVisionModel(docs, 'v1');

    await setVisionModel(docs, null);

    expect(await readVisionId(docs)).toBeNull();
  });
});

/** 一份只活在内存里的文档库：这几条测的是"写没写对"，不是"盘上落没落"。 */
function fakeDocs(models: ReturnType<typeof upsertModelProfile>) {
  // 模型档案住在系统配置文档里（`readModelDoc` 读的是它的 `models` 段），
  // 替身因此要按那个形状给，否则测的是"我编了个什么"。
  let raw = JSON.stringify({ models });
  return {
    read: async () => raw,
    write: async (_key: string, value: string) => {
      raw = value;
    },
    exists: async () => true,
    delete: async () => true,
    list: async () => [],
  } as never;
}
