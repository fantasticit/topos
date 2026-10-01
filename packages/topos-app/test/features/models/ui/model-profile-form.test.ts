import { describe, expect, it } from 'vitest';

import {
  emptyProfileDraft,
  validProfileDraft,
  withPurpose,
} from '@/features/models/ui/model-profile-form.js';

describe('模型配置表单校验', () => {
  it.each([
    [{ contextWindow: 0 }],
    [{ contextWindow: 1.5 }],
    [{ rpmLimit: -1 }],
    [{ rpmLimit: 1.5 }],
    [{ defaults: { purpose: 'chat', temperature: -0.1 } }],
    [{ defaults: { purpose: 'chat', temperature: 2.1 } }],
    [{ defaults: { purpose: 'chat', topP: 1.1 } }],
    [{ defaults: { purpose: 'chat', maxOutputTokens: 0 } }],
  ])('非法对话参数不能提交：%j', (patch) => {
    expect(validProfileDraft({ ...emptyProfileDraft('c1', 'chat'), ...patch })).toBe(false);
  });

  it('合法边界与正整数可以提交', () => {
    expect(
      validProfileDraft({
        ...emptyProfileDraft('c1', 'chat'),
        contextWindow: 1,
        rpmLimit: 1,
        defaults: { purpose: 'chat', temperature: 0, topP: 1, maxOutputTokens: 1 },
      }),
    ).toBe(true);
  });

  it('Embedding 维度由平台校验，扩展用途参数原样交给插件', () => {
    const embedding = withPurpose(emptyProfileDraft('c1', 'embedding'), 'embedding');
    const extension = withPurpose(emptyProfileDraft('c1', 'extension'), 'acme.speech', [
      {
        value: 'acme.speech',
        label: '语音合成',
        inputModalities: ['text'],
        outputModalities: ['audio'],
      },
    ]);

    expect(
      validProfileDraft({ ...embedding, defaults: { purpose: 'embedding', dimensions: 0 } }),
    ).toBe(false);
    expect(
      validProfileDraft({ ...embedding, defaults: { purpose: 'embedding', dimensions: 768 } }),
    ).toBe(true);
    expect(
      validProfileDraft({
        ...extension,
        defaults: { purpose: 'acme.speech', voice: 'calm' },
      }),
    ).toBe(true);
    expect(extension.outputModalities).toEqual(['audio']);
  });
});
