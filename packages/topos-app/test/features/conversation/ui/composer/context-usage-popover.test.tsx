import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContextUsagePopover } from '@/features/conversation/ui/composer/ContextUsagePopover.js';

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
    /*
     * **两次，不是一次**：挂载时拉一次（按钮上那个环要有数），点开时再拉一次
     * （一轮跑到半截点开，看到的该是此刻的数）。两条各自的理由写在
     * 「按钮上那个环」与「点开面板那一下」两节里。
     */
    expect(load).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll('[data-context-usage-part]')).toHaveLength(4);
    expect(document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress')).toBe(
      '19.3',
    );
    expect(document.querySelector('[data-context-usage-trigger]')?.getAttribute('aria-label')).toBe(
      '查看上下文用量，已使用 19.3%',
    );
  });

  /**
   * **旧值必须先真的到过屏幕上**，否则这条用例守不住"清掉"那一半。
   *
   * 它从前用的 `oldLoad` 是一个到断言结束都不 resolve 的 promise：旧值从没进过 state，
   * 也就无从观察它有没有被清掉——把负责清空的那个 effect 整个删掉，这条照样绿。
   * 现在先让旧值落地（`data-progress` 看得见），再换 `load`。
   */
  it('切换会话时清掉旧值，且旧请求晚到也不能覆盖新会话', async () => {
    let resolveOld: ((value: Awaited<ReturnType<typeof usageOf>>) => void) | undefined;
    // 前几次都如常答；最后一次挂住，用来演"上一条会话的应答晚到"。
    const oldLoad = vi.fn(() => {
      if (oldLoad.mock.calls.length > 1) {
        return new Promise<Awaited<ReturnType<typeof usageOf>>>((resolve) => {
          resolveOld = resolve;
        });
      }
      return Promise.resolve(usageOf(10_000));
    });
    const newLoad = vi.fn(() => new Promise<Awaited<ReturnType<typeof usageOf>>>(() => undefined));
    const view = render(<ContextUsagePopover load={oldLoad} />);
    // 上一条会话那份**确实摆到过屏幕上**：6.0% 是它。
    await waitFor(() =>
      expect(
        document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress'),
      ).toBe('6'),
    );

    view.rerender(<ContextUsagePopover load={newLoad} />);
    await waitFor(() => expect(newLoad).toHaveBeenCalledOnce());
    /*
     * **换了会话，上一条的数字当场从屏幕上撤下来**，而不是挂在那儿等新的到达——
     * 新会话那一问要读整份日志，在途期间挂着别人的百分比就是拿别人的数字冒充这一条。
     */
    expect(document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress')).toBe(
      '0',
    );

    view.rerender(<ContextUsagePopover load={newLoad} />);
    resolveOld?.(usageOf(80_000));
    await Promise.resolve();
    // 上一条会话的应答晚到，照样进不来：它属于另一条会话。
    expect(document.querySelector('[data-context-usage-ring]')?.getAttribute('data-progress')).toBe(
      '0',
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
    // 面板打开之后（挂载一次 + 点开一次）那一问挂住，用来看刷新途中面板还在不在。
    const load = vi.fn(() => {
      if (load.mock.calls.length > 2) {
        return new Promise<ReturnType<typeof usageOf>>((resolve) => {
          resolveNext = resolve;
        });
      }
      return Promise.resolve(usageOf(50_000));
    });
    const view = render(<ContextUsagePopover load={load} revision="a" />);
    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull(),
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    view.rerender(<ContextUsagePopover load={load} revision="b" />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3));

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

/**
 * **点开面板要重取一次。**
 *
 * `open` 从依赖里摘掉是「关着也要有数」的必要动作，但它顺手拿走了**用户唯一能主动
 * 触发的重取时机**，而那条通路管着两件事：
 *
 *  - 一轮跑到半截时点开面板，看到的是这一轮**开始时**的数——而那一刻恰恰是他最想
 *    知道用量的时候（相位在一轮里只在几个点变，中间跑三十个工具调用它一动不动）；
 *  - 失败之后没有任何出路。那行字写着「请稍后重试」，可关了再开不重取、点按钮不重取，
 *    对一条已经 `idle`、用户又没发新消息的会话，那可能是永远——按
 *    `rules/user-facing-copy.md` 的判据（读完知不知道下一步该做什么），那句话在骗人。
 *
 * 所以按**上升沿**加回来：只在 `false → true` 那一下重取，且**不清已有的那份**（清了
 * 就又塌回加载态，正是 bug #3）。
 */
describe('点开面板那一下', () => {
  it('重取一次——不然一轮跑到半截点开，看到的是这轮开始时的数', async () => {
    const load = vi.fn(async () => usageOf(50_000));
    render(<ContextUsagePopover load={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());

    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);

    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('重取时不清已有的那份——清了就又塌回加载态', async () => {
    let resolveSecond: ((value: ReturnType<typeof usageOf>) => void) | undefined;
    const load = vi
      .fn(() => Promise.resolve(usageOf(50_000)))
      .mockImplementationOnce(() => Promise.resolve(usageOf(50_000)))
      .mockImplementationOnce(
        () =>
          new Promise<ReturnType<typeof usageOf>>((resolve) => {
            resolveSecond = resolve;
          }),
      );
    render(<ContextUsagePopover load={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());

    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    // 第二问还在路上，而面板必须已经是完整的那一份，不是「正在计算…」。
    await waitFor(() =>
      expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull(),
    );
    resolveSecond?.(usageOf(60_000));
  });

  /**
   * **失败之后还有救。** 这是那句「请稍后重试」唯一能兑现的地方。
   */
  it('上一次失败了，再点开能重试', async () => {
    const load = vi
      .fn(() => Promise.resolve(usageOf(50_000)))
      .mockImplementationOnce(() => Promise.reject(new Error('读不到')))
      .mockImplementationOnce(() => Promise.resolve(usageOf(50_000)));
    render(<ContextUsagePopover load={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());

    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);

    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(document.querySelector('[data-context-usage-panel]')).not.toBeNull(),
    );
  });

  it('关闭那一下不重取——只认上升沿', async () => {
    const load = vi.fn(async () => usageOf(50_000));
    render(<ContextUsagePopover load={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    fireEvent.click(document.querySelector('[data-context-usage-trigger]') as Element);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    fireEvent.click(document.querySelector('[aria-label="关闭上下文用量"]') as Element);

    expect(load).toHaveBeenCalledTimes(2);
  });
});
