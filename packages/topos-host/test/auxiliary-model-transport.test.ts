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

    expect(transport.id).toContain('http://127.0.0.1:8080/v1');
    expect(typeof transport.stream).toBe('function');
  });

  it('端点变化会改变传输身份，避免复用另一端点生成的向量缓存', () => {
    const profile = {
      id: 'embedding',
      channelId: 'channel-1',
      displayName: '向量模型',
      baseUrl: 'http://127.0.0.1:8080/v1',
      auth: 'none' as const,
      remoteModelId: 'embedding-model',
      purpose: 'embedding' as const,
      inputModalities: ['text'] as const,
      outputModalities: ['text'] as const,
      defaults: { purpose: 'embedding' as const, dimensions: 768 },
      fillUsage: [],
    };

    expect(auxiliaryModelTransport(profile, '').id).not.toBe(
      auxiliaryModelTransport({ ...profile, baseUrl: 'http://127.0.0.1:9090/v1' }, '').id,
    );
  });
});
