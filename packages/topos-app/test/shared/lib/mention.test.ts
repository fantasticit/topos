import { describe, expect, it } from 'vitest';

import {
  mentionPlainText,
  parseMentions,
  sanitizeMentionPart,
  segmentsOf,
  serializeMention,
} from '@/shared/lib/mention.js';

describe('mention token', () => {
  it('三种 kind round-trip，混排正文顺序不变', () => {
    const text = [
      serializeMention({ kind: 'expert', id: 'researcher', label: 'researcher' }),
      ' 设计个网页 ',
      serializeMention({ kind: 'expert', id: 'reviewer', label: 'reviewer' }),
      ' ',
      serializeMention({ kind: 'file', id: 'a1', label: 'notes.bin' }),
    ].join('');
    expect(parseMentions(text).map((span) => span.mention)).toEqual([
      { kind: 'expert', id: 'researcher', label: 'researcher' },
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

  it('开放扩展 kind 按通用文法解析', () => {
    const raw = '@foo{x} 尾巴';
    expect(parseMentions(raw).map((span) => span.mention)).toEqual([
      { kind: 'foo', id: 'x', label: 'x' },
    ]);
    expect(segmentsOf(raw)).toEqual([
      { type: 'mention', mention: { kind: 'foo', id: 'x', label: 'x' } },
      { type: 'text', text: ' 尾巴' },
    ]);
  });

  it('非法 kind 语法与破括号当文本留下', () => {
    const raw = '@Foo{x} 尾巴 @expert{ok';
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

describe('expert 的名字', () => {
  /**
   * `expert` 从前不认 `id|label`，于是名字在序列化那一步就被丢掉了：写进事件的是
   * `@expert{local-claude-code}`，任何一处再想显示「Claude Code」都无米可炊。
   */
  it('expert 与 agent、file 走同一套解析，往返不丢名字', () => {
    const expert = { kind: 'expert' as const, id: 'local-claude-code', label: 'Claude Code' };
    const token = serializeMention(expert);

    expect(token).toContain('|');
    expect(parseMentions(token).map((span) => span.mention)).toEqual([expert]);
  });

  it('拿不到 label 时退回 id，而不是丢掉整条', () => {
    expect(parseMentions('@expert{local-claude-code}').map((span) => span.mention)).toEqual([
      { kind: 'expert', id: 'local-claude-code', label: 'local-claude-code' },
    ]);
  });

  it('收成人话时用的是名字，不是标识', () => {
    expect(mentionPlainText('@expert{local-claude-code|Claude Code} 你好')).toBe(
      '@Claude Code 你好',
    );
  });
});
