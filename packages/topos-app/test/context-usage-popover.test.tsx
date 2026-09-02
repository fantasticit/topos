import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContextUsagePopover } from '@/ContextUsagePopover.js';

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

/**
 * **按钮上那个环要跟着用量长，不能只在点开的那一刻才有数。**
 *
 * ## 用户报的两条现象
 *
 * 1. 「上下文按钮的进度不会增长，只有点击的时候才会刷新」；
 * 2. 「展开的时候刷新会导致弹窗抖动」。
 *
 * ## 同一段 effect 里的两个毛病
 *
 * 那段 effect 从前是 `if (!open) return`，且开头无条件 `setUsage(undefined)`：
 *
 * - 关着的时候一次都不拉，于是环恒为 0——用户看到的「不会增长」就是它；而且每次
 *   **关闭**面板还会把已经拿到的那份清掉，下次打开又从零开始。
 * - 刷新时先清空再拉，面板于是塌成一行「正在计算…」再撑回完整高度，Popover 跟着
 *   重新定位——那就是「抖动」。而它的依赖里有 `load`，那个函数在 `App.tsx` 里是
 *   渲染时现造的，模型流式输出期间每秒重画几十次，于是抖个不停。
 *
 * ## 两条判据分开钉
 *
 * 「关着也拉」与「刷新不清空」是两件事：只修前一件，抖动照旧；只修后一件，环照旧
 * 不动。所以下面各有一条。
 */
describe('按钮上那个环', () => {
  it('没打开也拉一次——不然它恒为 0，用户看到的是"进度不会增长"', async () => {
    const load = vi.fn(async () => usageOf(50_000));

    render(<ContextUsagePopover load={load} />);

    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress'),
      ).toBe('29.8'),
    );
  });

  /**
   * **`revision` 是"该重算了"的信号。** 它由上层给（会话相位变了、一轮跑完了），
   * 而不是这一层自己定时轮询：服务端那一问要读整份会话日志再投影一遍，按帧拉会
   * 把它变成一个持续的重活。
   */
  it('revision 变了就重拉，这样每轮跑完环都会往前走', async () => {
    const load = vi.fn(async () => usageOf(50_000));
    const view = render(<ContextUsagePopover load={load} revision="idle" />);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());

    view.rerender(<ContextUsagePopover load={load} revision="running" />);

    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('同一个 revision 重画多少次都不再拉——那一问不便宜', async () => {
    const load = vi.fn(async () => usageOf(50_000));
    const view = render(<ContextUsagePopover load={load} revision="idle" />);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());

    view.rerender(<ContextUsagePopover load={load} revision="idle" />);
    view.rerender(<ContextUsagePopover load={load} revision="idle" />);

    expect(load).toHaveBeenCalledOnce();
  });
});

describe('展开着刷新时', () => {
  /**
   * **手上那份要留着，直到新的到达。** 清空会让面板塌成一行「正在计算…」，Popover
   * 重新定位一次，用户看到的就是抖动。判据落在"面板一直在"上，不落在高度——后者
   * 是表现层，jsdom 也算不出来。
   */
  it('面板不塌回加载态——那一下就是用户说的抖动', async () => {
    let resolveNext: ((value: ReturnType<typeof usageOf>) => void) | undefined;
    const load = vi
      .fn(async () => usageOf(50_000))
      .mockImplementationOnce(async () => usageOf(50_000))
      .mockImplementationOnce(
        () =>
          new Promise<ReturnType<typeof usageOf>>((resolve) => {
            resolveNext = resolve;
          }),
      );
    const view = render(<ContextUsagePopover load={load} revision="a" />);
    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull(),
    );

    view.rerender(<ContextUsagePopover load={load} revision="b" />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    // 新的那一份还在路上，而面板必须还摆在那儿。
    expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull();
    resolveNext?.(usageOf(60_000));
    await waitFor(() =>
      expect(
        document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress'),
      ).toBe('35.7'),
    );
  });
});
