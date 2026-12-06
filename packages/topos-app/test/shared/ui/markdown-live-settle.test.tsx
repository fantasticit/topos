import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

/*
 * 守的不变量：一段流式正文定稿时不整棵卸载重挂。长回复在流式中会分段（超过 2000 字），
 * 从前分段时根节点是一层 `<div>`、定稿时是 `MarkdownFlow` 本身，根类型一变 React 就把
 * 整段重建；Streamdown 的 `streaming` 与 `static` 也是两棵树。代码块于是先变回纯文本
 * 再上色，选区和高度一起跳。判据看 DOM 节点身份。
 *
 * 另一条（用户裁决）：流式中的代码块不上色，定稿时才上色，且上色发生在同一个节点上。
 * 「上没上色」看代码行被切成几个记号：未上色时一行一个，上色后按语法切成多个。
 */
afterEach(cleanup);

const tokensOfFirstLine = (pre: Element | null) =>
  pre?.querySelector('code > span')?.children.length ?? 0;

const CODE = ['```ts', 'const answer = 42;', '```'].join('\n');
const PARAGRAPH = '这一段说明当前的处理步骤，并记录必要的核对结论与后续安排。'.repeat(4);
const LONG_TEXT = [
  CODE,
  '',
  ...Array.from({ length: 40 }, (_, index) => `第 ${String(index)} 段：${PARAGRAPH}\n`),
].join('\n');

/*
 * 代码块的高亮壳是懒加载的：第一次渲染先出 Suspense 的占位，加载完换成正式那一份。
 * 先等它加载完一次，后面的渲染才不会把「占位换正式」误当成重挂。
 */
beforeAll(async () => {
  const { container, unmount } = render(<MarkdownBody text={CODE} live={false} />);
  await waitFor(() => expect(container.querySelector('pre')).not.toBeNull());
  const placeholder = container.querySelector('pre');
  await waitFor(() => expect(container.querySelector('pre')).not.toBe(placeholder));
  unmount();
});

it('分段的流式正文定稿时，已写完的代码块不重挂', async () => {
  const { container, rerender } = render(<MarkdownBody text={LONG_TEXT} live />);
  await waitFor(() => expect(container.querySelector('pre')).not.toBeNull());
  const before = container.querySelector('pre');
  const firstSegment = container.querySelector('.markdown-flow');
  expect(container.querySelectorAll('.markdown-flow').length).toBeGreaterThan(1);
  rerender(<MarkdownBody text={LONG_TEXT} live={false} />);
  await waitFor(() => expect(container.querySelectorAll('.markdown-flow').length).toBe(1));
  expect(container.querySelector('.markdown-flow')).toBe(firstSegment);
  expect(container.querySelector('pre')).toBe(before);
  expect(container.textContent).toContain('第 39 段');
});

it('流式中的代码块不上色，定稿时在同一个节点上上色', async () => {
  // 同一份代码并排一份已定稿的作参照：参照上好了色，流式那份仍不上色，不靠睡眠等待。
  const live = render(<MarkdownBody text={CODE} live />);
  const settled = render(<MarkdownBody text={CODE} live={false} />);
  await waitFor(() =>
    expect(tokensOfFirstLine(settled.container.querySelector('pre'))).toBeGreaterThan(1),
  );
  const before = live.container.querySelector('pre');
  expect(tokensOfFirstLine(before)).toBe(1);
  live.rerender(<MarkdownBody text={CODE} live={false} />);
  await waitFor(() =>
    expect(tokensOfFirstLine(live.container.querySelector('pre'))).toBeGreaterThan(1),
  );
  expect(live.container.querySelector('pre')).toBe(before);
});
