import { expect, it } from 'vitest';
import { modelListOf } from '@/features/models/data/model-list.js';
import { compatibleChatModels } from '@/features/models/model/model-compatibility.js';
it('供应商与档案快照贯穿解码，停用后同一模型不进入对话选择候选', () => {
  const channel = {
    id: 'source',
    displayName: '供应商',
    baseUrl: 'http://127.0.0.1:9/v1',
    auth: 'none',
    providerAvailable: true,
    provider: {
      kind: 'sample',
      ownerId: '@fixture/source',
      baseUrl: 'http://127.0.0.1:9',
      catalog: [{ id: 'model' }],
    },
  };
  const profile = {
    id: 'p',
    channelId: 'source',
    displayName: '模型',
    remoteModelId: 'model',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
    available: true,
  };
  const active = modelListOf({ currentId: 'p', channels: [channel], profiles: [profile] });
  expect(active.channels[0]?.provider).toEqual(channel.provider);
  expect(compatibleChatModels(active.models).map((one) => one.id)).toEqual(['p']);
  const disabled = modelListOf({
    currentId: 'p',
    channels: [{ ...channel, providerAvailable: false }],
    profiles: [{ ...profile, available: false }],
  });
  expect(disabled.channels[0]?.providerAvailable).toBe(false);
  expect(compatibleChatModels(disabled.models)).toEqual([]);
});
