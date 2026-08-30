import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ContextUsagePopover } from '@/ui/ContextUsagePopover.js';
import type { ContextUsage } from '@/ui/context-usage.js';
afterEach(cleanup);
const usage = (tokens: number): ContextUsage => ({
  estimatedTokens: tokens,
  limitTokens: tokens || 100,
  limitSource: 'assumed',
  unsizedBlobs: 2,
  parts: [
    { kind: 'tools', estimatedTokens: tokens },
    { kind: 'system', estimatedTokens: 0 },
  ],
});
it('服务缺席不显示入口；读取失败后可关闭再打开重试', async () => {
  const load = vi
    .fn<() => Promise<ContextUsage>>()
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValue(usage(100));
  const view = render(<ContextUsagePopover load={undefined} />);
  expect(view.container.childElementCount).toBe(0);
  view.rerender(<ContextUsagePopover load={load} />);
  fireEvent.click(document.querySelector('[data-context-usage-trigger]')!);
  await waitFor(() => expect(document.querySelector('[role=alert]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-context-usage-trigger]')!);
  fireEvent.click(document.querySelector('[data-context-usage-trigger]')!);
  await waitFor(() => expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull());
  expect(load).toHaveBeenCalledTimes(2);
  fireEvent.click(document.querySelector('[aria-label="关闭上下文用量"]')!);
  expect(
    document.querySelector('[data-context-usage-trigger]')?.getAttribute('aria-expanded'),
  ).not.toBe('true');
});
it.each([500, 5000, 50_000, 1_000_000, 10_000_000])(
  '各种规模只展示有效分类，进度不超过100：%s',
  async (tokens) => {
    render(<ContextUsagePopover load={async () => usage(tokens)} />);
    fireEvent.click(document.querySelector('[data-context-usage-trigger]')!);
    await waitFor(() =>
      expect(document.querySelectorAll('[data-context-usage-part]')).toHaveLength(1),
    );
    expect(document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress')).toBe(
      '100',
    );
  },
);
it('旧读取失败不能覆盖新会话的成功结果', async () => {
  let reject!: (cause: unknown) => void;
  const old = () =>
    new Promise<ContextUsage>((_resolve, fail) => {
      reject = fail;
    });
  const view = render(<ContextUsagePopover load={old} />);
  fireEvent.click(document.querySelector('[data-context-usage-trigger]')!);
  view.rerender(<ContextUsagePopover load={async () => usage(100)} />);
  await waitFor(() => expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull());
  await act(async () => reject(Error('old')));
  expect(document.querySelector('[role=alert]')).toBeNull();
});
