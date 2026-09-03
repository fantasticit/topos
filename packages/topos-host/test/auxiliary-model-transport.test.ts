import { describe, expect, it } from 'vitest';

import { auxiliaryModelTransport } from '@/auxiliary-model-transport.js';

describe('辅助模型传输装配', () => {
  it('用模型档案与凭证具体化 OpenAI 兼容传输', () => {
    const transport = auxiliaryModelTransport(
      {
        id: 'organizer',
        channelId: 'channel-1',
        displayName: '整理模型',
        baseUrl: 'http://127.0.0.1:8080/v1',
        auth: 'bearer',
        remoteModelId: 'organizer-model',
        purpose: 'chat',
        inputModalities: ['text'],
        outputModalities: ['text'],
        defaults: { purpose: 'chat' },
        fillUsage: ['cacheReadTokens'],
      },
      'secret',
    );

    expect(transport.id).toBe('openai');
    expect(typeof transport.stream).toBe('function');
  });
});
