import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  currentModelProfile,
  removeModelProfile,
  selectModelProfile,
  upsertModelChannel,
  upsertModelProfile,
  isModelCompatible,
  type ModelProfile,
  type ModelProfileDoc,
} from '@/composition';

const withChannel = upsertModelChannel(
  EMPTY_MODEL_DOC,
  {
    id: 'c1',
    displayName: '本地渠道',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:9',
    auth: 'bearer',
  },
  'k1',
);

const profile = (id: string, remoteModelId = 'demo'): ModelProfile => ({
  id,
  channelId: 'c1',
  displayName: id,
  remoteModelId,
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  fillUsage: [],
});

describe('模型配置增删改', () => {
  it('接受插件声明的开放用途与默认参数，core 只做通用一致性校验', () => {
    const custom: ModelProfile = {
      ...profile('speech'),
      purpose: 'acme.speech',
      outputModalities: ['audio'],
      defaults: { purpose: 'acme.speech', voice: 'calm' },
    };

    const saved = upsertModelProfile(withChannel, custom);

    expect(saved.profiles[0]?.defaults).toEqual({ purpose: 'acme.speech', voice: 'calm' });
    expect(
      isModelCompatible(custom, {
        anyOf: [{ purpose: 'acme.speech', outputModalities: ['audio'] }],
      }),
    ).toBe(true);
  });

  it('原样保留插件命名空间的档案元数据，只拒绝非对象外壳', () => {
    const custom: ModelProfile = {
      ...profile('extended'),
      extensions: { 'acme.speech': { transport: 'streaming' } },
    };

    expect(upsertModelProfile(withChannel, custom).profiles[0]?.extensions).toEqual({
      'acme.speech': { transport: 'streaming' },
    });
    expect(() =>
      upsertModelProfile(withChannel, {
        ...custom,
        extensions: [] as unknown as Readonly<Record<string, unknown>>,
      }),
    ).toThrow('模型扩展配置必须是对象。');
  });

  it('同 id 替换，同远端标识的不同 id 可以并存', () => {
    const once = upsertModelProfile(withChannel, profile('p1', '旧'));
    const twice = upsertModelProfile(once, profile('p1', '新'));
    const variant = upsertModelProfile(twice, profile('p2', '新'));

    expect(variant.profiles.map(({ id, remoteModelId }) => [id, remoteModelId])).toEqual([
      ['p1', '新'],
      ['p2', '新'],
    ]);
  });

  it('删除当前模型同时清空默认指针', () => {
    let doc = upsertModelProfile(withChannel, profile('p1'));
    doc = selectModelProfile(doc, 'p1') as ModelProfileDoc;

    expect(removeModelProfile(doc, 'p1').currentId).toBeNull();
  });
});

describe('默认模型选择', () => {
  it('不存在或不兼容的模型不能成为新默认值', () => {
    const embedding = {
      ...profile('embedding'),
      purpose: 'embedding' as const,
      defaults: { purpose: 'embedding' as const },
    };
    const doc = upsertModelProfile(withChannel, embedding);

    expect(selectModelProfile(doc, 'missing')).toBeNull();
    expect(selectModelProfile(doc, 'embedding')).toBeNull();
  });

  it('Bearer 渠道缺少密钥时不能成为新默认值', () => {
    const withoutSecret = upsertModelProfile({ ...withChannel, channelSecrets: {} }, profile('p1'));

    expect(selectModelProfile(withoutSecret, 'p1')).toBeNull();
  });

  it('已选模型通过渠道解析端点与密钥', () => {
    let doc = upsertModelProfile(withChannel, profile('p1'));
    doc = selectModelProfile(doc, 'p1') as ModelProfileDoc;

    expect(currentModelProfile(doc)).toMatchObject({
      profile: { id: 'p1', baseUrl: 'http://127.0.0.1:9', remoteModelId: 'demo' },
      apiKey: 'k1',
    });
  });

  it('无默认值、渠道缺失或 bearer 密钥缺失时不可运行', () => {
    const saved = upsertModelProfile(withChannel, profile('p1'));
    expect(currentModelProfile(saved)).toBeNull();
    expect(currentModelProfile({ ...saved, currentId: 'p1', channels: [] })).toBeNull();
    expect(currentModelProfile({ ...saved, currentId: 'p1', channelSecrets: {} })).toBeNull();
  });

  it('无需认证的渠道不要求伪造密钥', () => {
    const local = upsertModelChannel(
      EMPTY_MODEL_DOC,
      { ...withChannel.channels[0]!, auth: 'none' },
      undefined,
    );
    const doc = { ...upsertModelProfile(local, profile('p1')), currentId: 'p1' };

    expect(currentModelProfile(doc)?.apiKey).toBe('');
  });
});
