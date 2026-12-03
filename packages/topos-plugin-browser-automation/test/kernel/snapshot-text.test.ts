import { describe, expect, it } from 'vitest';
import {
  maskFieldValues,
  rewriteRefs,
  truncateText,
  valuedFieldRefs,
} from '@/kernel/snapshot-text.js';

describe('快照编号改写', () => {
  it('把原始编号改成带快照序号的对外编号，并收集本次快照的全部原始编号', () => {
    const raw = ['- main [ref=e2]:', '  - link "go" [ref=f1e9] [cursor=pointer]:'].join('\n');
    const out = rewriteRefs(raw, 7);
    expect(out.text).toBe(
      ['- main [ref=7.e2]:', '  - link "go" [ref=7.f1e9] [cursor=pointer]:'].join('\n'),
    );
    expect([...out.refs].sort()).toEqual(['e2', 'f1e9']);
  });

  it('引号里的编号样文字是页面内容，不改写也不登记', () => {
    const raw = '- button "fake [ref=e1] and \\" [ref=e3]" [ref=e5]';
    const out = rewriteRefs(raw, 2);
    expect(out.text).toBe('- button "fake [ref=e1] and \\" [ref=e3]" [ref=2.e5]');
    expect([...out.refs]).toEqual(['e5']);
  });
});

describe('截断', () => {
  it('不超长原样返回；超长按整行截断并标明', () => {
    const text = ['aaaa', 'bbbb', 'cccc'].join('\n');
    expect(truncateText(text, 100)).toEqual({ text, truncated: false, totalChars: 14 });
    expect(truncateText(text, 11)).toEqual({ text: 'aaaa\nbbbb', truncated: true, totalChars: 14 });
    expect(truncateText(text, 14)).toMatchObject({ truncated: false });
  });

  it('第一行就超长时硬截断，仍不超过上限', () => {
    expect(truncateText('abcdefgh', 3)).toEqual({ text: 'abc', truncated: true, totalChars: 8 });
  });
});

describe('输入框的值', () => {
  const snapshot = [
    '- textbox "User" [ref=1.e5]: bob',
    '- textbox "Password" [ref=1.e7]: s3cret',
    '- textbox "Code" [ref=1.e9]: "123456"',
    '- textbox "Empty" [ref=1.e10]',
    '- paragraph [ref=1.e11]: plain words',
    '- combobox "color" [ref=1.e12]:',
  ].join('\n');

  it('只挑出带值的输入类节点', () => {
    expect(valuedFieldRefs(snapshot)).toEqual(['1.e5', '1.e7', '1.e9']);
  });

  it('只把指定编号的值打码，其余逐字不动', () => {
    const masked = maskFieldValues(snapshot, new Set(['1.e7', '1.e9']));
    const lines = masked.split('\n');
    expect(lines[0]).toBe('- textbox "User" [ref=1.e5]: bob');
    expect(lines[1]).toBe('- textbox "Password" [ref=1.e7]: ********');
    expect(lines[2]).toBe('- textbox "Code" [ref=1.e9]: ********');
    expect(masked).not.toContain('s3cret');
    expect(masked).not.toContain('123456');
    expect(lines.slice(3)).toEqual(snapshot.split('\n').slice(3));
  });
});
