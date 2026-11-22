import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

afterEach(cleanup);

it.each(['', ' '])('中文混合强调在流式与定稿中一致（末尾 %j）', (suffix) => {
  const text = `**中文：**甲*重要：*乙。${suffix}`;
  const { container, rerender } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('strong, [data-streamdown="strong"]')?.textContent).toBe('中文：');
  expect(container.querySelector('em')?.textContent).toBe('重要：');
  expect(container.textContent).toBe('中文：甲重要：乙。');

  rerender(<MarkdownBody text={text} live={false} />);
  expect(container.textContent).toBe('中文：甲重要：乙。');
});

it('流式期间仍预览未闭合的斜体', () => {
  const { container } = render(<MarkdownBody text="中文：*继续" live />);

  expect(container.querySelector('em')?.textContent).toBe('继续');
});

it('保留转义星号、行内代码和使用常规边界的下划线强调', () => {
  const text = '\\*原文 `*代码*` _斜体_';
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.textContent).toBe('*原文 *代码* 斜体');
  expect(container.querySelector('code')?.textContent).toBe('*代码*');
  expect(container.querySelector('em')?.textContent).toBe('斜体');
});
