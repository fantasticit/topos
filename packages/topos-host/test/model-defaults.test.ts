import { describe, expect, it } from 'vitest';

import { chatModelDefaultsOf } from '@/model-defaults.js';

const PROFILE = {
  id: 'profile-1',
  channelId: 'channel-1',
  displayName: '对话预设',
  remoteModelId: 'remote-model',
  purpose: 'chat' as const,
  inputModalities: ['text'] as const,
  outputModalities: ['text'] as const,
  defaults: {
    purpose: 'chat' as const,
    temperature: 0.3,
    topP: 0.7,
    maxOutputTokens: 2048,
  },
  fillUsage: [],
  baseUrl: 'http://127.0.0.1:11434/v1',
  auth: 'none' as const,
};

describe('对话模型预设', () => {
  it('逐字段投影到单轮配置', () => {
    expect(chatModelDefaultsOf(PROFILE)).toEqual({
      temperature: 0.3,
      topP: 0.7,
      maxOutputTokens: 2048,
    });
  });

  it('非对话用途不投影对话参数', () => {
    expect(
      chatModelDefaultsOf({
        ...PROFILE,
        purpose: 'embedding',
        defaults: { purpose: 'embedding', dimensions: 768 },
      }),
    ).toEqual({});
  });
});
