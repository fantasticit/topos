import { describe, expect, it } from 'vitest';
import { resolveThinking } from '@topos/core/thinking';

import {
  newThinkingConfig,
  saveCustomThinking,
  setThinkingOption,
  type LevelThinking,
} from '@/features/models/model/thinking-draft.js';
import {
  emptyProfileDraft,
  validProfileDraft,
  withPurpose,
} from '@/features/models/ui/model-profile-form.js';
import { asModelDoc } from '@/features/models/data/models-parse.js';
import { profileDraftOf } from '@/features/models/ui/model-profile-form.js';

const empty = (): LevelThinking => ({
  kind: 'levels',
  mapping: 'reasoning_effort',
  defaultValue: '',
  options: [],
});

describe('思考表单草稿', () => {
  it('模型列表保留插件声明的开放用途，不降级成未分类', () => {
    const [profile] = asModelDoc({
      profiles: [
        {
          id: 'speech',
          channelId: 'c',
          remoteModelId: 'speech-v1',
          purpose: 'acme.speech',
          inputModalities: ['text'],
          outputModalities: ['audio'],
          defaults: { purpose: 'acme.speech', voice: 'calm' },
        },
      ],
    }).profiles;

    expect(profile).toMatchObject({
      purpose: 'acme.speech',
      defaults: { purpose: 'acme.speech', voice: 'calm' },
    });
  });

  it('坏配置不阻断列表，修复后才能保存', () => {
    const profiles = asModelDoc({
      profiles: [
        {
          id: 'a',
          channelId: 'c',
          remoteModelId: 'a',
          purpose: 'chat',
          inputModalities: ['text'],
          outputModalities: ['text'],
        },
        {
          id: 'b',
          channelId: 'c',
          remoteModelId: 'b',
          purpose: 'chat',
          inputModalities: ['text'],
          outputModalities: ['text'],
          thinking: { ...empty(), defaultValue: 'missing' },
        },
      ],
    }).profiles;
    expect(profiles).toHaveLength(2);
    const draft = profileDraftOf(profiles[1]!);
    expect(validProfileDraft(draft)).toBe(false);
    expect(validProfileDraft({ ...draft, thinking: { kind: 'fixed' } })).toBe(true);
  });
  it('预制候选没有默认全选，新配置必须显式选择默认值', () => {
    const profile = emptyProfileDraft('channel', 'model');
    expect(newThinkingConfig('levels')).toEqual(empty());
    expect(validProfileDraft({ ...profile, thinking: newThinkingConfig('toggle') })).toBe(false);
    expect(validProfileDraft({ ...profile, thinking: empty() })).toBe(false);
    expect(validProfileDraft({ ...profile, thinking: { kind: 'fixed' } })).toBe(true);
  });

  it('勾选仅改变可选项，取消当前默认项阻止保存', () => {
    const config = {
      ...setThinkingOption(empty(), { value: 'high', enabled: true }),
      defaultValue: 'high',
    };
    const profile = { ...emptyProfileDraft('channel', 'model'), thinking: config };
    expect(validProfileDraft(profile)).toBe(true);
    const disabled = setThinkingOption(config, { value: 'high', enabled: false });
    expect(disabled.defaultValue).toBe('high');
    expect(validProfileDraft({ ...profile, thinking: disabled })).toBe(false);
  });

  it('自定义默认勾选、原生值传递，拒绝重复及空值', () => {
    const config = saveCustomThinking(empty(), ' ultra ', '深度分析');
    expect(config.options).toEqual([{ value: 'ultra', label: '深度分析', enabled: true }]);
    expect(resolveThinking({ ...config, defaultValue: 'ultra' })).toEqual({ effort: 'ultra' });
    expect(() => saveCustomThinking(config, ' ultra ', '')).toThrow();
    expect(() => saveCustomThinking(config, 'low', '')).toThrow();
    expect(() => saveCustomThinking(config, ' ', '')).toThrow();
  });

  it('编辑保持默认引用与勾选状态，切换非对话用途清理配置', () => {
    const config = { ...saveCustomThinking(empty(), 'ultra', ''), defaultValue: 'ultra' };
    const disabled = setThinkingOption(config, { value: 'ultra', enabled: false });
    const edited = saveCustomThinking(disabled, 'deep', '', 'ultra');
    expect(edited).toMatchObject({
      defaultValue: 'deep',
      options: [{ value: 'deep', enabled: false }],
    });
    expect(
      withPurpose({ ...emptyProfileDraft('channel', 'model'), thinking: config }, 'embedding')
        .thinking,
    ).toBeUndefined();
  });
});
