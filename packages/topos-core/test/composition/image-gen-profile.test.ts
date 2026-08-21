/**
 * **哪一个档案是生图模型**，由用户单独指定——与视觉那个**并列**，不是同一个。
 *
 * 「能识图的模型一般也能生图」不成立（论证在 `topos-plugin-vision/src/types.ts` 头部）：
 * Claude 全系不生图；GPT-4o 看得了图，生图要 `gpt-image-1` 走另一个端点；只有 Gemini
 * flash-image 那类能在 chat 里直接出图。拿视觉那个档案顶生图，得到的是设置页显示
 * 「已配置」、第一次生图返回 404。
 *
 * 两条容易漏的，与视觉那份逐字同理：
 *
 *  - `removeModelProfile` 是**显式重建对象**的。加一个字段而不改它，删任何一个无关档案
 *    都会把"谁是生图模型"顺手抹掉，而界面上看不出任何区别。
 *  - 指向被删档案的指针必须清掉：留一个悬空 id，现象是设置页显示已配置、一用就报
 *    「没有这个档案」。
 */
import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  imageGenProfileOf,
  removeModelProfile,
  selectImageGenModel,
  selectVisionModel,
  upsertModelProfile,
  visionProfileOf,
} from '@/composition/model-profiles';

const CHAT = {
  id: 'chat-1',
  displayName: '主力模型',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'qwen',
  fillUsage: [],
};

const VISION = { ...CHAT, id: 'vision-1', displayName: '视觉模型', model: 'qwen-vl' };
const DRAW = { ...CHAT, id: 'draw-1', displayName: '生图模型', model: 'gpt-image-1' };

function docWithAll() {
  const one = upsertModelProfile(EMPTY_MODEL_DOC, CHAT, 'k1');
  const two = upsertModelProfile(one, VISION, 'k2');
  return upsertModelProfile(two, DRAW, 'k3');
}

describe('生图模型档案', () => {
  it('缺省没有——没配过就是没配过，不拿视觉那个顶上', () => {
    expect(EMPTY_MODEL_DOC.imageGenId).toBeNull();
    expect(imageGenProfileOf(EMPTY_MODEL_DOC)).toBeUndefined();
  });

  it('指定之后取得出档案与它的密钥', () => {
    const doc = selectImageGenModel(docWithAll(), 'draw-1');

    expect(doc?.imageGenId).toBe('draw-1');
    const picked = imageGenProfileOf(doc!);
    expect([picked?.profile.model, picked?.apiKey]).toEqual(['gpt-image-1', 'k3']);
  });

  it('指向不存在的档案不许成立', () => {
    expect(selectImageGenModel(docWithAll(), '没有这个')).toBeNull();
  });

  it('可以取消指定', () => {
    const doc = selectImageGenModel(docWithAll(), 'draw-1');

    expect(selectImageGenModel(doc!, null)?.imageGenId).toBeNull();
  });

  it('删掉生图档案时把指针一并清掉——现象是设置页显示已配置、一用就报没有这个档案', () => {
    const doc = selectImageGenModel(docWithAll(), 'draw-1');

    expect(removeModelProfile(doc!, 'draw-1').imageGenId).toBeNull();
  });

  it('删别的档案不许把它顺手抹掉', () => {
    const doc = selectImageGenModel(docWithAll(), 'draw-1');

    expect(removeModelProfile(doc!, 'chat-1').imageGenId).toBe('draw-1');
  });

  it('没配密钥的档案取不出来——发不出去的请求不如当场说没配', () => {
    const doc = selectImageGenModel(upsertModelProfile(EMPTY_MODEL_DOC, DRAW, ''), 'draw-1');

    expect(imageGenProfileOf(doc!)).toBeUndefined();
  });

  it('两格互不干扰：指定生图不会顺手改掉视觉那一格，反过来也一样', () => {
    const both = selectImageGenModel(selectVisionModel(docWithAll(), 'vision-1')!, 'draw-1')!;

    expect([visionProfileOf(both)?.profile.id, imageGenProfileOf(both)?.profile.id]).toEqual([
      'vision-1',
      'draw-1',
    ]);
    // 删视觉那个只清视觉那一格：两个指针共用一段清理逻辑就会两个一起没。
    expect(removeModelProfile(both, 'vision-1').imageGenId).toBe('draw-1');
  });
});
