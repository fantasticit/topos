/**
 * 取数那一层的两个触发点与三条边界（整段论证在
 * `src/features/conversation/application/activity/use-background-processes.ts` 的文件头）。
 *
 * **计时器是假的**：`setInterval` 在这里是**轮询节拍**，用 `advanceTimersByTime` 刻意
 * 制造交错，不是「睡 N 毫秒然后直接断言」（`control/rules/coding-standards.md` 那条）。
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BACKGROUND_POLL_MS,
  useBackgroundProcesses,
} from '@/features/conversation/application/activity/use-background-processes.js';
import type { BackgroundProcessSnapshot } from '@/features/conversation/model/activity/background-processes.js';
import type { ConversationService } from '@/features/conversation/model/conversation-service.js';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

function running(id: string): BackgroundProcessSnapshot {
  return { id, command: 'pnpm dev', status: 'running', startedAt: Date.now() };
}

function settled(id: string): BackgroundProcessSnapshot {
  return { id, command: 'pnpm build', status: 'exited', startedAt: Date.now(), exitCode: 0 };
}

function serviceOf(
  next: () => readonly BackgroundProcessSnapshot[] | Promise<readonly BackgroundProcessSnapshot[]>,
) {
  /*
   * **替身是 `async` 的**，与生产那一份（`data/activity/background-commands.ts` 的
   * `listBackgroundProcesses`）同形：那一份是 `async function`，因此它的失败永远是
   * 一条被拒绝的 promise，不是一次同步抛出。替身写成同步抛的话，测的就是一个生产上
   * 不存在的形态。
   */
  const list = vi.fn(async (_sessionId: string) => next());
  const stop = vi.fn((_sessionId: string, _processId: string) => Promise.resolve());
  return {
    list,
    stop,
    service: {
      listBackgroundProcesses: list,
      stopBackgroundProcess: stop,
    } as unknown as ConversationService,
  };
}

/** 让所有已落地的 promise 跑完。**不推进时钟**，因此与轮询那一格互不干扰。 */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('后台进程取数：什么时候问', () => {
  it('挂上来就问一次', async () => {
    const { list, service } = serviceOf(() => []);

    renderHook(() => useBackgroundProcesses(service, 's1', 0));
    await flush();

    expect(list).toHaveBeenCalledWith('s1');
  });

  it('够不到宿主时一个请求都不发，也不炸', async () => {
    const { result } = renderHook(() => useBackgroundProcesses(undefined, 's1', 0));
    await flush();

    expect(result.current.view.items).toEqual([]);
  });

  it('没有会话时一个请求都不发', async () => {
    const { list, service } = serviceOf(() => []);

    renderHook(() => useBackgroundProcesses(service, null, 0));
    await flush();

    expect(list).not.toHaveBeenCalled();
  });

  it('新帧到了就重问一次——一条后台进程只可能由一次工具调用起起来', async () => {
    const { list, service } = serviceOf(() => []);
    const { rerender } = renderHook(({ pulse }) => useBackgroundProcesses(service, 's1', pulse), {
      initialProps: { pulse: 1 },
    });
    await flush();

    rerender({ pulse: 2 });
    await flush();

    expect(list).toHaveBeenCalledTimes(2);
  });

  it('同一会话的新帧发起查询时，旧列表保持可见直到答复回来', async () => {
    let answer = (_rows: readonly BackgroundProcessSnapshot[]): void => undefined;
    const pending = new Promise<readonly BackgroundProcessSnapshot[]>((resolve) => {
      answer = resolve;
    });
    const list = vi
      .fn<ConversationService['listBackgroundProcesses']>()
      .mockResolvedValueOnce([running('bg_1')])
      .mockImplementationOnce(() => pending);
    const service = {
      listBackgroundProcesses: list,
      stopBackgroundProcess: vi.fn(() => Promise.resolve()),
    } as unknown as ConversationService;
    const { result, rerender } = renderHook(
      ({ pulse }) => useBackgroundProcesses(service, 's1', pulse),
      { initialProps: { pulse: 1 } },
    );
    await flush();
    expect(result.current.view.items.map((item) => item.id)).toEqual(['bg_1']);

    rerender({ pulse: 2 });
    expect(list).toHaveBeenCalledTimes(2);
    expect(result.current.view.items.map((item) => item.id)).toEqual(['bg_1']);

    answer([running('bg_2')]);
    await flush();
    expect(result.current.view.items.map((item) => item.id)).toEqual(['bg_2']);
  });

  it('切会话先清空再问——上一条会话的进程与这一条毫无关系', async () => {
    const { service } = serviceOf(() => [running('bg_1')]);
    const { result, rerender } = renderHook(
      ({ sessionId }) => useBackgroundProcesses(service, sessionId, 0),
      { initialProps: { sessionId: 's1' } },
    );
    await flush();
    expect(result.current.view.items).toHaveLength(1);

    rerender({ sessionId: 's2' });

    // 还没等新会话那一份回来，屏幕上就已经不是上一条会话的进程了。
    expect(result.current.view.items).toEqual([]);
  });
});

describe('后台进程取数：轮询只在有东西在跑时走', () => {
  it('有东西在跑就按节拍重问', async () => {
    const { list, service } = serviceOf(() => [running('bg_1')]);
    renderHook(() => useBackgroundProcesses(service, 's1', 0));
    await flush();
    const before = list.mock.calls.length;

    await act(async () => {
      vi.advanceTimersByTime(BACKGROUND_POLL_MS);
    });
    await flush();

    expect(list.mock.calls.length).toBeGreaterThan(before);
  });

  it('一条都不在跑就一个请求都不发——没有任何东西会自己变', async () => {
    const { list, service } = serviceOf(() => [settled('bg_1')]);
    renderHook(() => useBackgroundProcesses(service, 's1', 0));
    await flush();
    const before = list.mock.calls.length;

    await act(async () => {
      vi.advanceTimersByTime(BACKGROUND_POLL_MS * 5);
    });
    await flush();

    expect(list.mock.calls.length).toBe(before);
  });

  it('最后一条跑完之后节拍就停了', async () => {
    let rows: readonly BackgroundProcessSnapshot[] = [running('bg_1')];
    const { list, service } = serviceOf(() => rows);
    const { result } = renderHook(() => useBackgroundProcesses(service, 's1', 0));
    await flush();

    rows = [settled('bg_1')];
    await act(async () => {
      vi.advanceTimersByTime(BACKGROUND_POLL_MS);
    });
    await flush();
    const afterSettled = list.mock.calls.length;
    expect(result.current.view.items).toEqual([]);

    await act(async () => {
      vi.advanceTimersByTime(BACKGROUND_POLL_MS * 5);
    });
    await flush();

    expect(list.mock.calls.length).toBe(afterSettled);
  });

  /**
   * **这一条是变异检验逼出来的。**
   *
   * 原来的实现用一个 `alive` 布尔挡"落在后面的答复"，而 effect 每次重跑都会把它置回
   * 真——于是它只挡得住卸载，挡不住**切会话**。把那个守卫整个删掉，当时一条用例都
   * 不红：那说明断言停在了没有区分力的那一层（「卸载之后别再 setState」），
   * 而真正会出事的是这一条。
   */
  it('切会话之后，上一条会话那次还在飞的答复不许落到屏幕上', async () => {
    let releaseFirst = (_rows: readonly BackgroundProcessSnapshot[]): void => undefined;
    const first = new Promise<readonly BackgroundProcessSnapshot[]>((resolve) => {
      releaseFirst = resolve;
    });
    const list = vi.fn((sessionId: string) =>
      sessionId === 's1' ? first : Promise.resolve<readonly BackgroundProcessSnapshot[]>([]),
    );
    const service = {
      listBackgroundProcesses: list,
      stopBackgroundProcess: vi.fn(() => Promise.resolve()),
    } as unknown as ConversationService;
    const { result, rerender } = renderHook(
      ({ sessionId }) => useBackgroundProcesses(service, sessionId, 0),
      { initialProps: { sessionId: 's1' } },
    );
    await flush();

    // 还没答复就切走了。
    rerender({ sessionId: 's2' });
    await flush();
    // 上一条会话那次这才答复回来。
    releaseFirst([running('bg_old')]);
    await flush();

    expect(result.current.view.items).toEqual([]);
  });

  it('卸载之后节拍不再走——留一个定时器敲一个已经没人看的屏幕', async () => {
    const { list, service } = serviceOf(() => [running('bg_1')]);
    const { unmount } = renderHook(() => useBackgroundProcesses(service, 's1', 0));
    await flush();

    unmount();
    const before = list.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(BACKGROUND_POLL_MS * 3);
    });

    expect(list.mock.calls.length).toBe(before);
  });
});

describe('后台进程取数：拉失败与停止', () => {
  it('拉失败不清空——「宿主没答复」与「一条都没有」在屏幕上同形', async () => {
    let fail = false;
    const { service } = serviceOf(() => {
      if (fail) {
        throw new Error('boom');
      }
      return [running('bg_1')];
    });
    const { result } = renderHook(() => useBackgroundProcesses(service, 's1', 0));
    await flush();
    expect(result.current.view.items).toHaveLength(1);

    fail = true;
    await act(async () => {
      vi.advanceTimersByTime(BACKGROUND_POLL_MS);
    });
    await flush();

    expect(result.current.view.items).toHaveLength(1);
  });

  it('停一条会点名会话与进程，停完立刻重问', async () => {
    const { list, stop, service } = serviceOf(() => [running('bg_1')]);
    const { result } = renderHook(() => useBackgroundProcesses(service, 's1', 0));
    await flush();
    const before = list.mock.calls.length;

    await act(async () => {
      await result.current.stop('bg_1');
    });
    await flush();

    expect(stop).toHaveBeenCalledWith('s1', 'bg_1');
    expect(list.mock.calls.length).toBeGreaterThan(before);
  });

  it('够不到宿主时停止要抛，不静悄悄什么都不做', async () => {
    const { result } = renderHook(() => useBackgroundProcesses(undefined, 's1', 0));
    await flush();

    await expect(result.current.stop('bg_1')).rejects.toBeInstanceOf(Error);
  });
});
