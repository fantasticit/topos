import { describe, expect, it } from 'vitest';

import {
  parseMentions,
  sanitizeMentionPart,
  segmentsOf,
  serializeMention,
} from '@/shared/lib/mention.js';

describe('mention token', () => {
  it('三种 kind round-trip，混排正文顺序不变', () => {
    const text = [
      serializeMention({ kind: 'skill', id: 'research', label: 'research' }),
      ' 设计个网页 ',
      serializeMention({ kind: 'expert', id: 'reviewer', label: 'reviewer' }),
      ' ',
      serializeMention({ kind: 'file', id: 'a1', label: 'notes.bin' }),
    ].join('');
    expect(parseMentions(text).map((span) => span.mention)).toEqual([
      { kind: 'skill', id: 'research', label: 'research' },
      { kind: 'expert', id: 'reviewer', label: 'reviewer' },
      { kind: 'file', id: 'a1', label: 'notes.bin' },
    ]);
    expect(segmentsOf(text).map((part) => part.type)).toEqual([
      'mention',
      'text',
      'mention',
      'text',
      'mention',
    ]);
  });

  it('非法 kind 与破括号当文本留下', () => {
    const raw = '@foo{x} 尾巴 @skill{ok';
    expect(parseMentions(raw)).toEqual([]);
    expect(segmentsOf(raw)).toEqual([{ type: 'text', text: raw }]);
  });

  it('剥掉 id/label 里的花括号和竖线', () => {
    expect(sanitizeMentionPart('a{b}|c')).toBe('abc');
  });

  it('file 无竖线时 label 等于 id', () => {
    const token = serializeMention({ kind: 'file', id: 'a1', label: 'a1' });
    expect(parseMentions(token).map((span) => span.mention)).toEqual([
      { kind: 'file', id: 'a1', label: 'a1' },
    ]);
  });
});
