import { createLaunchpadService } from '@/features/launchpad/data/launchpad-service.js';
import { useMemo } from 'react';
/**
 * `useSummon`：召唤这件事在界面上的全部状态。
 *
 * **它守的是同一个失败形态**（本仓已经为它写过三遍注释）：用户选了一位专家，界面上
 * 挂着一枚漂亮的芯片，而运行时一切照旧、零报错。因此这里的断言一律落在
 * 「RPC 发出去了没有、参数对不对」，而不是落在某个 state 上——state 对而 RPC 没发，
 * 正是那个形态本身。
 *
 * 会话刚建出来那一刻的竞态与 `use-team-picker.test.tsx` 是同一个：一次读可能先于写
 * 被宿主处理（读到旧值）却晚于写才回话，把刚落下去的选择盖回去。
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useSummon } from '@/features/launchpad/application/use-summon.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { createFakeHost } from '../../../fake-host.js';

afterEach(() => {
  cleanup();
});

const CATALOG = {
  experts: [{ provider: 'expert-package', id: 'ui-designer', lead: 'UI Designer', members: [] }],
  groups: [
    {
      provider: '@fixture/roster',
      id: 'software-company',
      lead: 'tech-lead',
      members: ['engineer'],
    },
  ],
};

interface Recorded {
  readonly method: string;
  readonly params?: Record<string, unknown> | undefined;
}

/** 一个记账的假宿主：召唤四条自己答，其余交给底下那个。 */
function summonHost(): { readonly bridge: HostBridge; readonly seen: Recorded[] } {
  const inner = createFakeHost();
  const seen: Recorded[] = [];
  let summoned: { provider: string; id: string } | null = null;
  const bridge: HostBridge = {
    ...inner,
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (!method.startsWith('summon.')) {
        return inner.call(method, params);
      }
      seen.push({ method, ...(params === undefined ? {} : { params }) });
      if (method === 'summon.list') {
        return CATALOG;
      }
      if (method === 'summon.current') {
        return { summoned };
      }
      if (method === 'summon.select') {
        summoned = { provider: String(params?.provider), id: String(params?.id) };
        return { summoned };
      }
      summoned = null;
      return { summoned: null };
    },
  };
  return { bridge, seen };
}

/**
 * 一个会「读到旧值」的宿主：`summon.current` 在被调用那一刻定死答案，等闸放开才回话。
 * 真宿主上这对应的是"读请求先于写请求被处理，回话却更晚到达"。
 */
function stalingHost(): {
  readonly bridge: HostBridge;
  readonly seen: Recorded[];
  release(): void;
} {
  const inner = createFakeHost();
  const seen: Recorded[] = [];
  let summoned: { provider: string; id: string } | null = null;
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const bridge: HostBridge = {
    ...inner,
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (!method.startsWith('summon.')) {
        return inner.call(method, params);
      }
      seen.push({ method, ...(params === undefined ? {} : { params }) });
      if (method === 'summon.list') {
        return CATALOG;
      }
      if (method === 'summon.current') {
        const answer = summoned;
        await gate;
        return { summoned: answer };
      }
      summoned = { provider: String(params?.provider), id: String(params?.id) };
      return { summoned };
    },
  };
  return {
    bridge,
    seen,
    release: () => {
      open();
    },
  };
}

function mount(host: HostBridge, sessionId: string | null) {
  return renderHook(
    (props: { sessionId: string | null }) =>
      useSummon({
        service: useMemo(() => createLaunchpadService(host), []),
        workspaceId: 'w1',
        sessionId: props.sessionId,
        onError: () => undefined,
      }),
    { initialProps: { sessionId } },
  );
}

describe('目录', () => {
  it('挂上就把目录取回来，两栏分开', async () => {
    const host = summonHost();
    const { result } = mount(host.bridge, 's1');

    await waitFor(() => {
      expect(result.current.experts.map((one) => one.id)).toEqual(['ui-designer']);
    });
    expect(result.current.groups.map((one) => one.id)).toEqual(['software-company']);
  });

  /**
   * **等的是一个正向信号，不是"等一下再看空表"。**
   *
   * 上一版是 `await waitFor(() => expect(host.seen.length).toBe(0))`——`waitFor` 的
   * 回调第一次求值就通过，于是它**一次都没等**：一份「延迟一个 tick 才发请求」的
   * 实现照样过得去，而那正是这条要防的形态。
   *
   * 现在同一台机器上并排跑两个 hook：一个工作区没定（`workspaceId: ''`），一个定了。
   * 先等**定了的那个真的发出了 `summon.list`**——那一刻证明副作用已经跑过一轮，
   * 该发的都发完了；此时另一个仍然一条都没发，才是"它真的没问"。
   */
  it('工作区还没定下来时一次都不问——空标识发过去宿主拒，而那与「一个都没装」同形', async () => {
    const idle = summonHost();
    const ready = summonHost();
    renderHook(() =>
      useSummon({
        service: useMemo(() => createLaunchpadService(idle.bridge), []),
        workspaceId: '',
        sessionId: 's1',
        onError: () => undefined,
      }),
    );
    renderHook(() =>
      useSummon({
        service: useMemo(() => createLaunchpadService(ready.bridge), []),
        workspaceId: 'w1',
        sessionId: 's1',
        onError: () => undefined,
      }),
    );

    await waitFor(() => {
      expect(ready.seen.some((one) => one.method === 'summon.list')).toBe(true);
    });
    expect(idle.seen).toEqual([]);
  });

  it('重新打开时再取一次——模型可能刚刚装上一个新的专家包', async () => {
    const host = summonHost();
    const { result } = mount(host.bridge, 's1');
    await waitFor(() => {
      expect(host.seen.some((one) => one.method === 'summon.list')).toBe(true);
    });
    const before = host.seen.filter((one) => one.method === 'summon.list').length;

    act(() => {
      result.current.onOpen?.();
    });

    await waitFor(() => {
      expect(host.seen.filter((one) => one.method === 'summon.list').length).toBeGreaterThan(
        before,
      );
    });
  });
});

describe('召唤', () => {
  it('会话在场时立刻发出 summon.select——不发的话运行时一切照旧', async () => {
    const host = summonHost();
    const { result } = mount(host.bridge, 's1');
    await waitFor(() => {
      expect(result.current.experts.length).toBe(1);
    });

    act(() => {
      result.current.onSummon?.({ provider: 'expert-package', id: 'ui-designer' });
    });

    await waitFor(() => {
      expect(host.seen.find((one) => one.method === 'summon.select')?.params).toMatchObject({
        sessionId: 's1',
        provider: 'expert-package',
        id: 'ui-designer',
      });
    });
  });

  it('屏幕上那枚芯片立刻指向刚选的那位', async () => {
    const host = summonHost();
    const { result } = mount(host.bridge, 's1');

    act(() => {
      result.current.onSummon?.({ provider: '@fixture/roster', id: 'software-company' });
    });

    await waitFor(() => {
      expect(result.current.summoned).toEqual({
        provider: '@fixture/roster',
        id: 'software-company',
      });
    });
  });

  it('取消发出 summon.clear，且芯片撤掉', async () => {
    const host = summonHost();
    const { result } = mount(host.bridge, 's1');
    act(() => {
      result.current.onSummon?.({ provider: 'expert-package', id: 'ui-designer' });
    });
    await waitFor(() => {
      expect(result.current.summoned).not.toBeNull();
    });

    act(() => {
      result.current.onClear?.();
    });

    await waitFor(() => {
      expect(host.seen.some((one) => one.method === 'summon.clear')).toBe(true);
    });
    expect(result.current.summoned).toBeNull();
  });
});

describe('会话建出来之前选的那一位', () => {
  it('会话一出现就落下去', async () => {
    const host = summonHost();
    const { result, rerender } = mount(host.bridge, null);

    act(() => {
      result.current.onSummon?.({ provider: 'expert-package', id: 'ui-designer' });
    });
    // 会话还没建出来，这时一个字都不该发。
    expect(host.seen.some((one) => one.method === 'summon.select')).toBe(false);

    rerender({ sessionId: 's1' });

    await waitFor(() => {
      expect(host.seen.find((one) => one.method === 'summon.select')?.params).toMatchObject({
        sessionId: 's1',
        id: 'ui-designer',
      });
    });
  });

  it('重新问到的旧值不许盖掉刚落下去的那个选择', async () => {
    const host = stalingHost();
    const { result, rerender } = mount(host.bridge, null);

    act(() => {
      result.current.onSummon?.({ provider: 'expert-package', id: 'ui-designer' });
    });
    rerender({ sessionId: 's1' });
    await waitFor(() => {
      expect(host.seen.some((one) => one.method === 'summon.select')).toBe(true);
    });

    // 那次读现在才回话，而它读到的是选择落盘之前的旧值（null）。
    act(() => {
      host.release();
    });

    await waitFor(() => {
      expect(result.current.summoned).toEqual({ provider: 'expert-package', id: 'ui-designer' });
    });
    rerender({ sessionId: 's1' });
    await waitFor(() => {
      expect(result.current.summoned).toEqual({ provider: 'expert-package', id: 'ui-designer' });
    });
  });
});

describe('落不下去的时候', () => {
  it('报一次错并把本地那个选择撤掉，不留一个永远重试的待落项', async () => {
    const inner = createFakeHost();
    const errors: unknown[] = [];
    let tries = 0;
    const bridge: HostBridge = {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        if (method === 'summon.list') {
          return CATALOG;
        }
        if (method === 'summon.current') {
          return { summoned: null };
        }
        if (method === 'summon.select') {
          tries += 1;
          throw new Error('落不下去');
        }
        return inner.call(method, params);
      },
    };
    const { result } = renderHook(() =>
      useSummon({
        service: useMemo(() => createLaunchpadService(bridge), []),
        workspaceId: 'w1',
        sessionId: 's1',
        onError: (error) => {
          errors.push(error);
        },
      }),
    );

    act(() => {
      result.current.onSummon?.({ provider: 'expert-package', id: 'ui-designer' });
    });

    await waitFor(() => {
      expect(errors.length).toBe(1);
    });
    // 屏幕回到宿主报的那个：用户既看得见"没成"，也看得见"那么现在带的是谁"。
    await waitFor(() => {
      expect(result.current.summoned).toBeNull();
    });
    expect(tries).toBe(1);
  });
});
