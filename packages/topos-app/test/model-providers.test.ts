import { describe, expect, it } from 'vitest';

import { profileDraftOf, providerOf } from '@/model-providers.js';

describe('模型提供商预设', () => {
  it('预设只填端点，写出的是 core 档案字段', () => {
    expect(providerOf('ollama').baseUrl).toBe('http://127.0.0.1:11434/v1');
    const draft = profileDraftOf({ providerId: 'ollama', model: 'llama3', apiKey: 'sk' });
    expect(draft).toMatchObject({
      id: 'ollama-llama3',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'llama3',
      fillUsage: [],
      apiKey: 'sk',
    });
    expect(draft.displayName.includes('llama3')).toBe(true);
  });

  it('自定义提供商用手上填的端点', () => {
    expect(
      profileDraftOf({
        providerId: 'custom',
        model: 'mine',
        apiKey: '',
        baseUrl: 'http://127.0.0.1:9000/v1',
      }).baseUrl,
    ).toBe('http://127.0.0.1:9000/v1');
  });
});
