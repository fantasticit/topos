/**
 * **哪一块能力用哪个模型档案**，由用户自己指派，而 core 一个键都不解释。
 *
 * 这份用例取代了从前的 `vision-profile.test.ts` 与 `image-gen-profile.test.ts`：那两份
 * 各自守着 `ModelProfileDoc` 上一个具名字段（`visionId` / `imageGenId`），而具名字段
 * 正是被删掉的东西——它让 core 认识「视觉」这个概念，也让第三方插件想要一个自己的模型
 * 时唯一的路是去改 core。
 *
 * 三条被原样保留下来的判据（它们与字段名无关，与「指派」这件事本身有关）：
 *
 *  - **没指派就是没指派**，绝不随手挑一个顶上。挑错端点的账单比一条报错贵得多。
 *  - **指向被删档案的绑定必须清掉**：留一个悬空 id，现象是能力页显示「已配置」，
 *    而第一次用它才报「没有这个档案」——那时用户早忘了自己删过一个档案。
 *  - **没配密钥等于没指派**：一次注定被端点拒的请求要几十秒才回来，不如当场说清。
 *
 * 外加一条只有绑定表才有的：**两格互不干扰**。从前那是靠 `removeModelProfile` 里
 * 两行显式赋值维持的（漏一行的后果写在那段注释上）；现在是一次 filter，因此这一条
 * 换了个问法——「再加第三块能力，需不需要回来改这里」。
 */
import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  boundModelProfile,
  removeModelProfile,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
} from '@/composition/model-profiles';

const SEEING = 'topos.image-understanding';
const DRAWING = 'topos.image-generation';

const CHAT = {
  id: 'chat-1',
  channelId: 'channel-1',
  displayName: '主力模型',
  remoteModelId: 'qwen',
  purpose: 'chat' as const,
  inputModalities: ['text'] as const,
  outputModalities: ['text'] as const,
  defaults: { purpose: 'chat' as const },
  fillUsage: [],
};

const VISION = { ...CHAT, id: 'vision-1', displayName: '图像理解模型', remoteModelId: 'qwen-vl' };
const DRAW = { ...CHAT, id: 'draw-1', displayName: '图像生成模型', remoteModelId: 'gpt-image-1' };

function channelDoc(apiKey: string | undefined = 'k1') {
  return upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'channel-1',
      displayName: '本地渠道',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      auth: 'bearer',
    },
    apiKey,
  );
}

function docWithAll() {
  const one = upsertModelProfile(channelDoc(), CHAT);
  const two = upsertModelProfile(one, VISION);
  return upsertModelProfile(two, DRAW);
}

describe('能力块的模型指派', () => {
  it('没指派过就取不出任何东西——不拿主力模型顶上', () => {
    expect(EMPTY_MODEL_DOC.bindings).toEqual({});
    expect(boundModelProfile(EMPTY_MODEL_DOC, SEEING)).toBeUndefined();
  });

  it('指派之后取得出档案与它的密钥', () => {
    const doc = selectModelBinding(docWithAll(), SEEING, 'vision-1');

    const picked = boundModelProfile(doc!, SEEING);
    expect([picked?.profile.remoteModelId, picked?.apiKey]).toEqual(['qwen-vl', 'k1']);
  });

  it('指向不存在的档案不许成立', () => {
    expect(selectModelBinding(docWithAll(), SEEING, '没有这个')).toBeNull();
  });

  it('可以取消指派，取消之后就是没指派', () => {
    const doc = selectModelBinding(docWithAll(), SEEING, 'vision-1');
    const cleared = selectModelBinding(doc!, SEEING, null);

    expect(cleared?.bindings[SEEING]).toBeUndefined();
    expect(boundModelProfile(cleared!, SEEING)).toBeUndefined();
  });

  it('删掉被指派的那个档案时绑定一并清掉——悬空 id 要到用它那一刻才炸', () => {
    const doc = selectModelBinding(docWithAll(), SEEING, 'vision-1');

    expect(boundModelProfile(removeModelProfile(doc!, 'vision-1'), SEEING)).toBeUndefined();
  });

  it('删别的档案不许把指派顺手抹掉', () => {
    const doc = selectModelBinding(docWithAll(), SEEING, 'vision-1');

    expect(removeModelProfile(doc!, 'chat-1').bindings[SEEING]).toBe('vision-1');
  });

  it('没配密钥的档案取不出来——发不出去的请求不如当场说没配', () => {
    const doc = selectModelBinding(upsertModelProfile(channelDoc(''), VISION), SEEING, 'vision-1');

    expect(boundModelProfile(doc!, SEEING)).toBeUndefined();
  });

  /**
   * **两块能力各配各的。** 这一条防的是「一次清理把所有绑定一起带走」——那种实现在
   * 只有一块能力时与正确实现无法区分，而它的现象是用户删掉图像理解那个档案，
   * 图像生成也跟着不见了。
   */
  it('两块能力互不干扰：删掉其中一块绑的档案，另一块照旧', () => {
    const seeing = selectModelBinding(docWithAll(), SEEING, 'vision-1')!;
    const both = selectModelBinding(seeing, DRAWING, 'draw-1')!;

    expect(boundModelProfile(both, DRAWING)?.profile.id).toBe('draw-1');
    const dropped = removeModelProfile(both, 'vision-1');
    expect(boundModelProfile(dropped, SEEING)).toBeUndefined();
    expect(boundModelProfile(dropped, DRAWING)?.profile.id).toBe('draw-1');
  });

  /**
   * **同一个档案可以被两块能力同时绑。** 一个 Gemini flash-image 档案既看得了图也画得出图，
   * 而按「一个档案一个用途」写出来的实现会在这里把前一格挤掉——现象是用户指派了图像生成，
   * 图像理解那一格自己变空了。
   */
  it('同一个档案被两块能力同时绑得住', () => {
    const seeing = selectModelBinding(docWithAll(), SEEING, 'chat-1')!;
    const both = selectModelBinding(seeing, DRAWING, 'chat-1')!;

    expect([
      boundModelProfile(both, SEEING)?.profile.id,
      boundModelProfile(both, DRAWING)?.profile.id,
    ]).toEqual(['chat-1', 'chat-1']);
  });
});
