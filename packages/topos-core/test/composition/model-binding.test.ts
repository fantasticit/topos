/**
 * **哪一块能力用哪个模型档案**，由用户自己指派，而 core 一个键都不解释。
 *
 * 具名模型字段已被通用绑定表取代：core 不认识任何扩展能力，
 * 第三方插件可以直接使用自己的命名空间键。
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

const READER = 'acme.reader';
const WRITER = 'acme.writer';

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

const READ = { ...CHAT, id: 'read-1', displayName: '读取模型', remoteModelId: 'reader' };
const WRITE = { ...CHAT, id: 'write-1', displayName: '写入模型', remoteModelId: 'writer' };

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
  const two = upsertModelProfile(one, READ);
  return upsertModelProfile(two, WRITE);
}

describe('能力块的模型指派', () => {
  it('没指派过就取不出任何东西——不拿主力模型顶上', () => {
    expect(EMPTY_MODEL_DOC.bindings).toEqual({});
    expect(boundModelProfile(EMPTY_MODEL_DOC, READER)).toBeUndefined();
  });

  it('指派之后取得出档案与它的密钥', () => {
    const doc = selectModelBinding(docWithAll(), READER, 'read-1');

    const picked = boundModelProfile(doc!, READER);
    expect([picked?.profile.remoteModelId, picked?.apiKey]).toEqual(['reader', 'k1']);
  });

  it('指向不存在的档案不许成立', () => {
    expect(selectModelBinding(docWithAll(), READER, '没有这个')).toBeNull();
  });

  it('可以取消指派，取消之后就是没指派', () => {
    const doc = selectModelBinding(docWithAll(), READER, 'read-1');
    const cleared = selectModelBinding(doc!, READER, null);

    expect(cleared?.bindings[READER]).toBeUndefined();
    expect(boundModelProfile(cleared!, READER)).toBeUndefined();
  });

  it('删掉被指派的那个档案时绑定一并清掉——悬空 id 要到用它那一刻才炸', () => {
    const doc = selectModelBinding(docWithAll(), READER, 'read-1');

    expect(boundModelProfile(removeModelProfile(doc!, 'read-1'), READER)).toBeUndefined();
  });

  it('删别的档案不许把指派顺手抹掉', () => {
    const doc = selectModelBinding(docWithAll(), READER, 'read-1');

    expect(removeModelProfile(doc!, 'chat-1').bindings[READER]).toBe('read-1');
  });

  it('没配密钥的档案不能建立新绑定——发不出去的请求不如当场说没配', () => {
    const doc = selectModelBinding(upsertModelProfile(channelDoc(''), READ), READER, 'read-1');

    expect(doc).toBeNull();
  });

  /**
   * **两块能力各配各的。** 这一条防的是「一次清理把所有绑定一起带走」——那种实现在
   * 只有一块能力时与正确实现无法区分，而它的现象是用户删掉一个档案时，
   * 另一个无关绑定也跟着不见。
   */
  it('两块能力互不干扰：删掉其中一块绑的档案，另一块照旧', () => {
    const reading = selectModelBinding(docWithAll(), READER, 'read-1')!;
    const both = selectModelBinding(reading, WRITER, 'write-1')!;

    expect(boundModelProfile(both, WRITER)?.profile.id).toBe('write-1');
    const dropped = removeModelProfile(both, 'read-1');
    expect(boundModelProfile(dropped, READER)).toBeUndefined();
    expect(boundModelProfile(dropped, WRITER)?.profile.id).toBe('write-1');
  });

  /**
   * **同一个档案可以被两块能力同时绑。** 按「一个档案一个用途」写出来的
   * 实现会在这里把前一格挤掉。
   */
  it('同一个档案被两块能力同时绑得住', () => {
    const reading = selectModelBinding(docWithAll(), READER, 'chat-1')!;
    const both = selectModelBinding(reading, WRITER, 'chat-1')!;

    expect([
      boundModelProfile(both, READER)?.profile.id,
      boundModelProfile(both, WRITER)?.profile.id,
    ]).toEqual(['chat-1', 'chat-1']);
  });
});
