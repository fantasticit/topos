import { describe, expect, it } from 'vitest';

import {
  expertPreviewOf,
  markdownBodyOf,
  prettyJsonOf,
} from '@/features/skill-catalog/model/asset-preview.js';

describe('技能正文预览', () => {
  it('YAML 头剥掉，只留 markdown 正文', () => {
    const text = [
      '---',
      'name: grill-me',
      'description: 逼问',
      '---',
      '',
      '### 技能描述',
      '- bash',
    ].join('\n');
    expect(markdownBodyOf(text)).toContain('### 技能描述');
    expect(markdownBodyOf(text).startsWith('---')).toBe(false);
  });

  it('没有头的原文整段留下', () => {
    expect(markdownBodyOf('### 技能描述')).toBe('### 技能描述');
  });
});

describe('专家 JSON 预览', () => {
  it('拆出描述、工具、档位、模式，认不出的键另列', () => {
    const preview = expertPreviewOf(
      JSON.stringify({
        name: 'debugger',
        description: '排障员',
        tools: ['Read'],
        tier: 'deep',
        mode: 'read-only',
        promptSections: ['34-subagent'],
      }),
    );
    expect(preview?.description).toBe('排障员');
    expect(preview?.tools).toEqual(['Read']);
    expect(preview?.tier).toBe('deep');
    expect(preview?.mode).toBe('read-only');
    expect(preview?.extras).toEqual([{ key: 'promptSections', value: '["34-subagent"]' }]);
  });

  it('不是对象 JSON 给不出预览', () => {
    expect(expertPreviewOf('[]')).toBeUndefined();
    expect(expertPreviewOf('不是 json')).toBeUndefined();
  });

  it('pretty 失败时给不出', () => {
    expect(prettyJsonOf('{')).toBeUndefined();
  });
});
