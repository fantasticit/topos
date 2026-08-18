/**
 * **哪一个档案是视觉模型**，由用户自己指定。
 *
 * 复用模型档案那一整套（端点、密钥、0600 的文档），而不是另起一份配置：另起一份就有了
 * "密钥存在哪"的第二个真相，而它迟早与第一份漂移——那正是 `models.json` 被删掉的理由。
 *
 * 两条容易漏的：
 *
 *  - `removeModelProfile` 是**显式重建对象**的（只列了三个字段）。加一个字段而不改它，
 *    删任何一个无关档案都会把"谁是视觉模型"顺手抹掉，而界面上看不出任何区别。
 *  - 指向被删档案的指针必须清掉：留一个悬空 id，下次用图的时候才炸。
 */
import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  removeModelProfile,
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

function docWithBoth() {
  const one = upsertModelProfile(EMPTY_MODEL_DOC, CHAT, 'k1');
  return upsertModelProfile(one, VISION, 'k2');
}

describe('视觉模型档案', () => {
  it('缺省没有——没配过就是没配过，不是"随便挑一个"', () => {
    expect(EMPTY_MODEL_DOC.visionId).toBeNull();
    expect(visionProfileOf(EMPTY_MODEL_DOC)).toBeUndefined();
  });

  it('指定之后取得出档案与它的密钥', () => {
    const doc = selectVisionModel(docWithBoth(), 'vision-1');

    expect(doc?.visionId).toBe('vision-1');
    const picked = visionProfileOf(doc!);
    expect([picked?.profile.model, picked?.apiKey]).toEqual(['qwen-vl', 'k2']);
  });

  it('指向不存在的档案不许成立', () => {
    expect(selectVisionModel(docWithBoth(), '没有这个')).toBeNull();
  });

  it('可以取消指定', () => {
    const doc = selectVisionModel(docWithBoth(), 'vision-1');

    expect(selectVisionModel(doc!, null)?.visionId).toBeNull();
  });

  it('删掉视觉档案时把指针一并清掉——悬空 id 要到用图那一刻才炸', () => {
    const doc = selectVisionModel(docWithBoth(), 'vision-1');

    expect(removeModelProfile(doc!, 'vision-1').visionId).toBeNull();
  });

  it('删别的档案不许把它顺手抹掉', () => {
    const doc = selectVisionModel(docWithBoth(), 'vision-1');

    expect(removeModelProfile(doc!, 'chat-1').visionId).toBe('vision-1');
  });

  it('没配密钥的档案取不出来——发不出去的请求不如当场说没配', () => {
    const doc = selectVisionModel(upsertModelProfile(EMPTY_MODEL_DOC, VISION, ''), 'vision-1');

    expect(visionProfileOf(doc!)).toBeUndefined();
  });
});
