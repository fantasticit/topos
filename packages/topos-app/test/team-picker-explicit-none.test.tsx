/**
 * **「显式选了不带团队」必须压过宿主报的那个值。**
 *
 * ## 这不是在修一个 bug，是在给一个**偶然成立**的安全上锁
 *
 * `use-team-picker.ts` 的注释把话说死了：`undefined` = 没选过，`null` = 显式选了
 * 不带，「后者要压过环境变量里那个初始值，因此与"没选过"必须分得开」。而实现是
 * `pendingTeam ?? hostTeam`——`??` 对 `null` 与 `undefined` 一视同仁，**看上去**
 * 正好把注释要求分开的那两者合并了。
 *
 * 实测下来今天咬不到人，原因在另一个文件里：`app-flows.ts` 的 `onPickTeam` 有两支，
 * **有会话时走 `setHostTeam`、根本不碰 `pendingTeam`**，没会话时才走 `setPendingTeam`
 * （而那时 `hostTeam` 恒为初始的 `null`——`refresh` 在 `session === null` 时不设它）。
 * 两个 state 在任一时刻至多只有一个有话说，于是 `??` 永远撞不上「一个显式的 `null`
 * 面对一个非空的 `hostTeam`」那种组合。
 *
 * **这个安全依赖那两支互斥，而那件事没有任何地方写着。** 谁把它们合并成一律走
 * `pendingTeam`（一个看起来纯是简化的重构），`??` 当场咬人：用户点「不带团队」，
 * 那一格弹回上一个团队。变异验过——合并之后本文件红 2 条。
 *
 * 所以这几条守的不是当下的缺陷，是那条**没写下来的前提**。黑板落进转录之后代价更大：
 * 选了不带团队，那张成员卡还挂着上一个团队的人。
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { HostBridge } from '@/host-bridge.js';
import { useTeamPicker } from '@/use-team-picker.js';

import { createFakeHost } from './fake-host.js';

afterEach(() => {
  cleanup();
});

/**
 * 一个「当下带着 review」的宿主——环境变量给了初始值时就是这个形态。
 *
 * `slowWrite` 给的是一次**还没落地的写**：不给就即刻落地（多数用例要的形态）。
 */
function hostWithTeam(slowWrite?: Promise<void>): HostBridge {
  const inner = createFakeHost();
  let selected: string | null = 'review';
  return {
    ...inner,
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (method === 'team.list') {
        return { names: ['review'], builtin: [] };
      }
      if (method === 'team.current') {
        return { name: selected };
      }
      if (method === 'team.select') {
        await slowWrite;
        selected = (params?.name ?? null) as string | null;
        return { name: selected };
      }
      return inner.call(method, params);
    },
  };
}

/**
 * **会话必须是真的**：`sessionId === null` 时 refresh 压根不问宿主（会话还没建出来
 * 问不出当下带谁），`hostTeam` 恒为初始的 `null`——那种情形下 `??` 的缺陷根本
 * 显不出来，用例会绿得毫无意义。
 */
const INPUT = {
  workspaceId: 'w1',
  sessionId: 's1',
  onError: (): void => undefined,
};

describe('显式选了不带团队', () => {
  it('屏幕上那一格跟着变成"不带"，而不是弹回宿主报的那个', async () => {
    const bridge = hostWithTeam();
    const { result } = renderHook(() => useTeamPicker({ ...INPUT, bridge }));

    await waitFor(() => {
      expect(result.current.currentTeam).toBe('review');
    });
    act(() => {
      result.current.onPickTeam?.(null);
    });

    expect(result.current.currentTeam).toBeNull();
  });

  /**
   * **「没选过」照旧跟着宿主走。** 上一条不是把 `hostTeam` 整个焊死——那会让页脚
   * 那一格在谁都没点过时说不出真话，而它是常驻的。
   */
  it('没选过时仍然跟着宿主报的走', async () => {
    const bridge = hostWithTeam();
    const { result } = renderHook(() => useTeamPicker({ ...INPUT, bridge }));

    await waitFor(() => {
      expect(result.current.currentTeam).toBe('review');
    });
  });

  /**
   * **落盘还在路上的那一段**。这是 `??` 唯一可能显形的窗口：`pendingTeam` 已经是
   * `null`（用户点过了），而 `hostTeam` 还是宿主上一次报的那个——`null ?? 'review'`
   * 会把屏幕弹回 `review`，也就是用户点完之后那一格闪一下又变回去。
   *
   * 落盘失败时这不是"闪一下"，是**一直如此**：`catch` 里不动 `hostTeam`，
   * `pendingTeam` 也不清，于是那一格永远显示着一个用户明确取消掉的团队。
   */
  it('落盘还没回来时那一格已经是"不带"，不弹回旧值', async () => {
    const inner = createFakeHost();
    let open = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let selected: string | null = 'review';
    const bridge: HostBridge = {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        if (method === 'team.list') {
          return { names: ['review'], builtin: [] };
        }
        if (method === 'team.current') {
          return { name: selected };
        }
        if (method === 'team.select') {
          // 闸没放开就不回话——真宿主上这对应一次慢的写。
          await gate;
          selected = (params?.name ?? null) as string | null;
          return { name: selected };
        }
        return inner.call(method, params);
      },
    };
    const { result } = renderHook(() => useTeamPicker({ ...INPUT, bridge }));

    await waitFor(() => {
      expect(result.current.currentTeam).toBe('review');
    });
    act(() => {
      result.current.onPickTeam?.(null);
    });

    expect(result.current.currentTeam).toBeNull();
    open();
  });

  /**
   * **打开团队菜单不许把还没落盘的那个选择挤掉。**
   *
   * 自动刷新那条效应有 `pendingTeam !== undefined` 的护栏（注释里写明了理由），而
   * `onOpenTeams` 走的是同一个 `refresh`、却没有那道护栏——同一件事两份实现，其中
   * 一份漂移了。`onOpenTeams` 触发得极易：`+` 菜单里的团队档、输入框里敲一个 `/`。
   *
   * 复现就是用户真会做的那一串：会话还没建出来时点「不带团队」，第一次发送把会话建出来
   * （落盘在途），随手敲个 `/`——那一格当场弹回他刚刚明确取消掉的团队。
   */
  it('落盘还在路上时打开菜单，不许把宿主报的那个写回那一格', async () => {
    // 写卡在途中（真宿主上就是一次慢的写）：这一段正是用户敲 `/` 的那一段。
    const bridge = hostWithTeam(new Promise<void>(() => undefined));
    const { result, rerender } = renderHook(
      (props: { sessionId: string | null }) => useTeamPicker({ ...INPUT, ...props, bridge }),
      { initialProps: { sessionId: null as string | null } },
    );

    act(() => {
      result.current.onPickTeam?.(null);
    });
    rerender({ sessionId: 's1' });
    await act(async () => {
      result.current.onOpenTeams?.();
    });

    expect(result.current.currentTeam).toBeNull();
  });

  /**
   * **打开菜单读回来的旧值，落盘完成之后也不许翻上来。**
   *
   * 这是自动刷新那条效应注释里写死的那个竞态，换了个入口重演一遍：读请求先于写请求
   * 被宿主处理（读到的是旧团队），回话却晚于写。落盘完成时 `pendingTeam` 已清，
   * 那一格改由 `hostTeam` 说话——而那次晚到的读正好把它写成旧值。差别不是"闪一下"：
   * 此后不再有任何一次读会纠正它，页脚一直挂着用户没选的那个团队，黑板也跟着去读
   * 那个团队的板。
   */
  it('打开菜单读到的旧值，晚于落盘回来时也不许盖掉刚落下去的选择', async () => {
    const inner = createFakeHost();
    let selected: string | null = 'review';
    let reads = 0;
    let landWrite = (): void => undefined;
    let answerRead = (): void => undefined;
    const write = new Promise<void>((resolve) => {
      landWrite = resolve;
    });
    const read = new Promise<void>((resolve) => {
      answerRead = resolve;
    });
    const bridge: HostBridge = {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        if (method === 'team.list') {
          return { names: ['review', 'beta'], builtin: [] };
        }
        if (method === 'team.current') {
          // 读在写落地之前被处理：这一刻的答案就是旧值。
          const answer = selected;
          reads += 1;
          // **只有头一次慢**：后来的读（落盘清掉待落标记之后自动那次）即刻回话，
          // 于是那次晚到的旧值是最后一个说话的——真宿主上两次读的快慢本就无保证。
          if (reads === 1) {
            await read;
          }
          return { name: answer };
        }
        if (method === 'team.select') {
          await write;
          selected = (params?.name ?? null) as string | null;
          return { name: selected };
        }
        return inner.call(method, params);
      },
    };
    const { result, rerender } = renderHook(
      (props: { sessionId: string | null }) => useTeamPicker({ ...INPUT, ...props, bridge }),
      { initialProps: { sessionId: null as string | null } },
    );

    act(() => {
      result.current.onPickTeam?.('beta');
    });
    rerender({ sessionId: 's1' });
    // 落盘在途时打开菜单：这一次读拿到的是旧团队。
    await act(async () => {
      result.current.onOpenTeams?.();
    });
    // 写先落地——那一格这时说的是用户选的那个。
    await act(async () => {
      landWrite();
    });
    // 那次读现在才回话。
    await act(async () => {
      answerRead();
    });

    expect(result.current.currentTeam).toBe('beta');
  });

  it('选了别的团队照样压过宿主那个', async () => {
    const bridge = hostWithTeam();
    const { result } = renderHook(() => useTeamPicker({ ...INPUT, bridge }));

    await waitFor(() => {
      expect(result.current.teamChoices.length).toBeGreaterThan(0);
    });
    act(() => {
      result.current.onPickTeam?.('review');
    });

    expect(result.current.currentTeam).toBe('review');
  });
});
