import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContextUsagePopover } from '@/ui/ContextUsagePopover.js';

afterEach(cleanup);

describe('上下文用量面板', () => {
  it('打开时即时读取当前会话并展示非空分类', async () => {
    const load = vi.fn(async () => ({
      estimatedTokens: 32_500,
      limitTokens: 168_000,
      limitSource: 'configured' as const,
      unsizedBlobs: 0,
      parts: [
        { kind: 'system' as const, estimatedTokens: 7_200 },
        { kind: 'conversation' as const, estimatedTokens: 4_100 },
        { kind: 'tools' as const, estimatedTokens: 19_500 },
        { kind: 'injected' as const, estimatedTokens: 1_700 },
      ],
    }));
    render(<ContextUsagePopover load={load} />);

    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);

    await waitFor(() =>
      expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull(),
    );
    expect(load).toHaveBeenCalledOnce();
    expect(document.querySelectorAll('[data-context-usage-part]')).toHaveLength(4);
    expect(document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress')).toBe(
      '19.3',
    );
    expect(document.querySelector('[data-context-usage-trigger]')?.getAttribute('aria-label')).toBe(
      '查看上下文用量，已使用 19.3%',
    );
  });

  it('切换会话时清掉旧值，且旧请求晚到也不能覆盖新会话', async () => {
    let resolveOld: ((value: Awaited<ReturnType<typeof usageOf>>) => void) | undefined;
    const oldLoad = vi.fn(
      () =>
        new Promise<Awaited<ReturnType<typeof usageOf>>>((resolve) => {
          resolveOld = resolve;
        }),
    );
    const newLoad = vi.fn(async () => usageOf(50_000));
    const view = render(<ContextUsagePopover load={oldLoad} />);
    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);
    await waitFor(() => expect(oldLoad).toHaveBeenCalledOnce());

    view.rerender(<ContextUsagePopover load={newLoad} />);
    await waitFor(() => expect(newLoad).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress'),
      ).toBe('29.8'),
    );

    resolveOld?.(usageOf(10_000));
    await Promise.resolve();
    expect(document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress')).toBe(
      '29.8',
    );
  });
});

function usageOf(estimatedTokens: number) {
  return {
    estimatedTokens,
    limitTokens: 168_000,
    limitSource: 'configured' as const,
    unsizedBlobs: 0,
    parts: [{ kind: 'conversation' as const, estimatedTokens }],
  };
}
