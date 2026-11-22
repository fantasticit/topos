import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

afterEach(cleanup);

const MIXED_EMPHASIS = '**中文：**甲*重要：*乙。';

it.each([
  ['', ''],
  [' ', ''],
  ['\u3000 ', '\u3000'],
  ['\n ', ''],
])('中文混合强调在流式与定稿中一致（末尾 %j）', (suffix, visibleSuffix) => {
  const text = MIXED_EMPHASIS + suffix;
  const visibleText = `中文：甲重要：乙。${visibleSuffix}`;
  const { container, rerender } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('strong, [data-streamdown="strong"]')?.textContent).toBe('中文：');
  expect(container.querySelector('em')?.textContent).toBe('重要：');
  expect(container.textContent).toBe(visibleText);

  rerender(<MarkdownBody text={text} live={false} />);
  expect(container.textContent).toBe(visibleText);
});

it('流式期间仍预览未闭合的斜体', () => {
  const { container } = render(<MarkdownBody text="*重点：*甲 *继续" live />);

  expect([...container.querySelectorAll('em')].map((part) => part.textContent)).toEqual([
    '重点：',
    '继续',
  ]);
});

it('流式强调补全不损坏同一段后面的闭合代码围栏', () => {
  const text = [MIXED_EMPHASIS, '', '```text', '代码*', '```'].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe('代码*');
});

it('保留转义星号、行内代码和使用常规边界的下划线强调', () => {
  const text = '\\*原文 `*代码*` _斜体_';
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.textContent).toBe('*原文 *代码* 斜体');
  expect(container.querySelector('code')?.textContent).toBe('*代码*');
  expect(container.querySelector('em')?.textContent).toBe('斜体');
});
