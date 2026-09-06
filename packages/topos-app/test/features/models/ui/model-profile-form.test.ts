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

  it('Embedding 维度必须是正整数，图像默认尺寸不能全空白', () => {
    const embedding = withPurpose(emptyProfileDraft('c1', 'embedding'), 'embedding');
    const image = withPurpose(emptyProfileDraft('c1', 'image'), 'image-generation');

    expect(
      validProfileDraft({ ...embedding, defaults: { purpose: 'embedding', dimensions: 0 } }),
    ).toBe(false);
    expect(
      validProfileDraft({ ...embedding, defaults: { purpose: 'embedding', dimensions: 768 } }),
    ).toBe(true);
    expect(
      validProfileDraft({
        ...image,
        defaults: { purpose: 'image-generation', defaultSize: '   ' },
      }),
    ).toBe(false);
    expect(
      validProfileDraft({
        ...image,
        defaults: { purpose: 'image-generation', defaultSize: '1024x1024' },
      }),
    ).toBe(true);
  });
});
