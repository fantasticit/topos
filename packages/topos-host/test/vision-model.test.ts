/**
 * 「指定给看图用的那个模型档案」的读写。
 *
 * 真正把图发出去的那一份（`visionPortOf`）已经搬进 `@topos/core`，用例跟着走了
 * （`packages/topos-core/test/composition/vision-port.test.ts`）——两个组合根共用同一份
 * 实现，判据也该只有一处。
 */
import { describe, expect, it } from 'vitest';

import { EMPTY_MODEL_DOC, upsertModelProfile } from '@topos/core';

import { readImageGenId, readVisionId, setImageGenModel, setVisionModel } from '@/vision.js';

const PROFILE = {
  id: 'v1',
  displayName: '视觉',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'qwen-vl',
  fillUsage: [],
};

const DRAW = { ...PROFILE, id: 'd1', displayName: '生图', model: 'gpt-image-1' };

describe('指定视觉模型', () => {
  it('读回来的就是刚指定的那个', async () => {
    const docs = fakeDocs(upsertModelProfile(EMPTY_MODEL_DOC, PROFILE, 'sk'));

    expect(await readVisionId(docs)).toBeNull();
    await setVisionModel(docs, 'v1');

    expect(await readVisionId(docs)).toBe('v1');
  });

  it('指向不存在的档案要报错，不许悄悄写进去', async () => {
    const docs = fakeDocs(EMPTY_MODEL_DOC);

    await expect(setVisionModel(docs, '没有这个')).rejects.toThrow();
    expect(await readVisionId(docs)).toBeNull();
  });

  it('可以取消指定', async () => {
    const docs = fakeDocs(upsertModelProfile(EMPTY_MODEL_DOC, PROFILE, 'sk'));
    await setVisionModel(docs, 'v1');

    await setVisionModel(docs, null);

    expect(await readVisionId(docs)).toBeNull();
  });
});

/**
 * 生图那一格与看图那一格**并列**：「能识图的模型一般也能生图」不成立，两格是两次不同
 * 的授权。这里守的是它们真的互不干扰——共用一段读写的话，指定生图会顺手把看图那格
 * 改掉，而界面上看不出任何区别，直到下一次用图。
 */
describe('指定生图模型', () => {
  it('读回来的就是刚指定的那个，且不动看图那一格', async () => {
    const docs = fakeDocs(
      upsertModelProfile(upsertModelProfile(EMPTY_MODEL_DOC, PROFILE, 'sk'), DRAW, 'sk2'),
    );
    await setVisionModel(docs, 'v1');

    await setImageGenModel(docs, 'd1');

    expect([await readImageGenId(docs), await readVisionId(docs)]).toEqual(['d1', 'v1']);
  });

  it('指向不存在的档案要报错，不许悄悄写进去——写进去的现象是设置页显示已配置', async () => {
    const docs = fakeDocs(EMPTY_MODEL_DOC);

    await expect(setImageGenModel(docs, '没有这个')).rejects.toThrow();
    expect(await readImageGenId(docs)).toBeNull();
  });

  it('可以取消指定', async () => {
    const docs = fakeDocs(upsertModelProfile(EMPTY_MODEL_DOC, DRAW, 'sk2'));
    await setImageGenModel(docs, 'd1');

    await setImageGenModel(docs, null);

    expect(await readImageGenId(docs)).toBeNull();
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
