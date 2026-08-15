/**
 * 零匹配时「最接近的候选」是怎么算出来的（`src/tools/match.ts`）。
 *
 * 这层单独测，是因为 `Edit` 的用例只能证明「有候选」，证明不了**挑得对**——
 * 一个永远返回文件头三行的实现照样能过那边的断言。
 */
import { describe, expect, it } from 'vitest';

import { findClosestSnippets } from '@/tools';

const FILE = [
  'const alpha = 1;',
  'const beta = 2;',
  '',
  'function compute(left, right) {',
  '  return left * right;',
  '}',
  '',
  'function shout(text) {',
  '  return `${text}!`;',
  '}',
].join('\n');

describe('findClosestSnippets', () => {
  it('挑出与待查文本最像的那一段，而不是文件开头', () => {
    const [best] = findClosestSnippets(
      FILE,
      'function compute(left, rite) {\n  return left * rite;\n}',
    );

    expect(best?.startLine).toBe(4);
    expect(best?.endLine).toBe(6);
    expect(best?.text).toContain('return left * right;');
  });

  it('候选按相似度降序，最像的排第一', () => {
    const found = findClosestSnippets(FILE, 'function shout(txt) {\n  return `${txt}!`;\n}', {
      limit: 2,
    });

    expect(found[0]?.startLine).toBe(8);
    expect(found[0]?.score).toBeGreaterThan(found[1]?.score ?? 1);
  });

  it('候选之间不重叠——三段一模一样的上下文对模型没有信息量', () => {
    const found = findClosestSnippets(FILE, 'function compute(left, right) {', { limit: 3 });
    const sorted = [...found].sort((left, right) => left.startLine - right.startLine);

    expect(found.length).toBeGreaterThan(1);
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index]?.startLine ?? 0).toBeGreaterThan(sorted[index - 1]?.endLine ?? 0);
    }
  });

  it('limit 决定返回条数上限', () => {
    expect(findClosestSnippets(FILE, 'const', { limit: 1 })).toHaveLength(1);
  });

  it('毫无相似度时返回空数组，不硬凑一个候选', () => {
    expect(findClosestSnippets('aaaa\nbbbb\n', 'ZZZZ')).toEqual([]);
  });

  it('空文件与空待查文本都返回空数组', () => {
    expect(findClosestSnippets('', 'anything')).toEqual([]);
    expect(findClosestSnippets(FILE, '')).toEqual([]);
  });

  it('待查文本比文件还长时按整个文件比一次，不越界', () => {
    const found = findClosestSnippets('const alpha = 1;\n', 'const alpha = 1;\nconst beta = 2;\n');

    expect(found[0]?.startLine).toBe(1);
    expect(found[0]?.endLine).toBe(2);
  });

  it('候选片段有行数上限，不会把半个文件塞回给模型', () => {
    const long = Array.from({ length: 200 }, (_, index) => `line ${index}`).join('\n');
    const [best] = findClosestSnippets(long, `${long}x`);

    expect((best?.text ?? '').split('\n').length).toBeLessThanOrEqual(40);
  });
});
