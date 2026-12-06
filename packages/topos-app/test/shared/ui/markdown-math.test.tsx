import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

/*
 * 守的不变量（U04）：`$…$` 行内、`$$…$$` 块级渲染成公式；数字紧跟 `$` 的是金额，不当公式；
 * 解析失败退回原文并标出失败；流式中未闭合的 `$$` 不被补全成公式，先按原文显示。
 * 公式引擎是懒加载的，渲染结果要等它加载完。
 */
afterEach(cleanup);

const math = (root: HTMLElement, kind: 'inline' | 'block') => [
  ...root.querySelectorAll<HTMLElement>(`[data-math="${kind}"]`),
];

it('行内与块级公式渲染，金额里的 $ 不误判', async () => {
  const text = [
    '方差 $\\sigma^2 = E[X]$，本月预算 $120 不受影响。',
    '',
    '$$',
    'f(x) = x^2',
    '$$',
  ].join('\n');
  const { container } = render(<MarkdownBody text={text} live={false} />);
  await waitFor(() => expect(container.querySelectorAll('.katex')).toHaveLength(2));
  expect(math(container, 'inline')).toHaveLength(1);
  expect(math(container, 'block')).toHaveLength(1);
  expect(math(container, 'block')[0]?.querySelector('.katex-display')).not.toBeNull();
  expect(container.querySelector('[data-math-error]')).toBeNull();
});

it('数字紧跟 $ 的成对金额不渲染成公式', async () => {
  const { container } = render(<MarkdownBody text="上月花了 $5 和 $10，合计 $15。" live={false} />);
  await waitFor(() => expect(container.querySelector('p')).not.toBeNull());
  expect(math(container, 'inline')).toHaveLength(0);
  expect(container.querySelector('.katex')).toBeNull();
});

it('解析失败退回原文并标出失败', async () => {
  const { container } = render(
    <MarkdownBody text={['$$', '\\frac{a}{b', '$$'].join('\n')} live={false} />,
  );
  await waitFor(() => expect(container.querySelector('[data-math-error]')).not.toBeNull());
  const failed = container.querySelector<HTMLElement>('[data-math-error]');
  expect(failed?.querySelector('code')?.textContent).toContain('\\frac{a}{b');
  expect(container.querySelector('.katex')).toBeNull();
});

it('流式中未闭合的 $$ 先按原文显示，不补成公式', async () => {
  const { container } = render(
    <MarkdownBody text={['开始推导：', '', '$$', 'f(x) = '].join('\n')} live />,
  );
  await waitFor(() => expect(container.querySelector('p')).not.toBeNull());
  expect(container.querySelector('.katex')).toBeNull();
  expect(math(container, 'block')).toHaveLength(0);
});
