import { createLaunchpadService } from '@/features/launchpad/data/launchpad-service.js';
import { useMemo } from 'react';
/**
 * **刷新那条路不许把还没落盘的那个选择挤掉。**
 *
 * ## 这份用例搬过一次家，搬家本身是那条修复的一部分
 *
 * 它原来钉在 `useTeamPicker` 上（`team-picker-explicit-none.test.tsx`）。界面上
 * 「这一段带着谁」此前有**两份互不通知的缓存**——团队那一份与召唤那一份读的是宿主
 * 同一个字段（`session-team.ts` 那份判别联合），漂移的现象是「芯片说带着甲，
 * `/` 里标着当前是乙」，两边都零报错。两份并作一份（只剩 `useSummon`）之后，
 * 这条不变式的主人也跟着换了。
 *
 * 那一份原有六条，其中四条在 `use-summon.test.tsx` 上逐字都有（跟着宿主走、
 * 显式取消压过宿主报的值、选中即刻更新芯片、晚到的读不许盖掉刚落下去的选择）。
 * **只搬这两条**：它们钉的是那道护栏的**两头**，而那道护栏是这个 hook 独有的。
 *
 * ## 护栏住在 `refresh` 自己身上，不住在调用点上
 *
 * `onOpen` 触发得极易（`+` 菜单、输入框里敲一个 `/`、目录页一露面），任何一个调用点
 * 漏掉那道挡板，用户在会话建出来之前的选择就会被随手一次刷新顶回去。**两头都要看**：
 * 发请求那一刻有待落的选择固然不能写，回话那一刻有也不能——那次读可能先于写被宿主
 * 处理（读到旧值）却晚于写才回话，把刚落下去的选择盖回去。
 *
 * 判据落在**芯片指着谁**上：这两个形态都不抛错，屏幕上看不出任何区别。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useSummon } from '@/features/launchpad/application/use-summon.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { createFakeHost } from '../../fake-host.js';

afterEach(() => {
  cleanup();
});

const CATALOG = {
  experts: [],
  groups: [
    { provider: '@fixture/roster', id: 'review', lead: 'lead' },
    { provider: '@fixture/roster', id: 'beta', lead: 'lead' },
  ],
};

const INPUT = { workspaceId: 'w1', onError: (): void => undefined };

function mount(bridge: HostBridge) {
  return renderHook(
    (props: { sessionId: string | null }) =>
      useSummon({
        ...INPUT,
        ...props,
        service: useMemo(() => createLaunchpadService(bridge), []),
      }),
    { initialProps: { sessionId: null as string | null } },
  );
}

/**
 * **落盘还在路上时打开选择器。**
 *
 * 复现就是用户真会做的那一串：会话还没建出来时选一个，第一次发送把会话建出来
 * （落盘在途），随手敲个 `/`——那一刻的刷新会去问宿主"当下带谁"，而宿主还没收到
 * 刚落下去的那次写。
 */
describe('落盘在途时的刷新', () => {
  it('打开选择器不许把宿主报的旧值写回芯片', async () => {
    const inner = createFakeHost();
    const bridge: HostBridge = {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        if (method === 'summon.list') {
          return CATALOG;
        }
        if (method === 'summon.current') {
          return { summoned: { provider: '@fixture/roster', id: 'review' } };
        }
        if (method === 'summon.select') {
          // 写卡在途中（真宿主上就是一次慢的写）：这一段正是用户敲 `/` 的那一段。
          return new Promise<never>(() => undefined);
        }
        return inner.call(method, params);
      },
    };
    const { result, rerender } = mount(bridge);

    act(() => {
      result.current.onSummon?.({ provider: '@fixture/roster', id: 'beta' });
    });
    rerender({ sessionId: 's1' });
    await act(async () => {
      result.current.onOpen?.();
    });

    expect(result.current.summoned).toEqual({ provider: '@fixture/roster', id: 'beta' });
  });

  /**
   * **读回来的旧值，落盘完成之后也不许翻上来。**
   *
   * 读请求先于写请求被宿主处理（读到的是旧的那一位），回话却晚于写。落盘完成时待落
   * 标记已清，芯片改由宿主那一份说话——而那次晚到的读正好把它写成旧值。差别不是
   * 「闪一下」：此后不再有任何一次读会纠正它，芯片一直挂着用户没选的那一位，
   * 看板也跟着去读那个团的板。
   */
  it('晚于落盘才回话的那次读，不许盖掉刚落下去的选择', async () => {
    const inner = createFakeHost();
    let selected: { provider: string; id: string } | null = {
      provider: '@fixture/roster',
      id: 'review',
    };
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
        if (method === 'summon.list') {
          return CATALOG;
        }
        if (method === 'summon.current') {
          // 读在写落地之前被处理：这一刻的答案就是旧值。
          const answer = selected;
          reads += 1;
          /*
           * **只有头一次慢**：后来的读（落盘清掉待落标记之后自动那次）即刻回话，
           * 于是那次晚到的旧值是最后一个说话的——真宿主上两次读的快慢本就无保证。
           */
          if (reads === 1) {
            await read;
          }
          return { summoned: answer };
        }
        if (method === 'summon.select') {
          await write;
          selected = { provider: String(params?.provider), id: String(params?.id) };
          return { summoned: selected };
        }
        return inner.call(method, params);
      },
    };
    const { result, rerender } = mount(bridge);

    act(() => {
      result.current.onSummon?.({ provider: '@fixture/roster', id: 'beta' });
    });
    rerender({ sessionId: 's1' });
    // 落盘在途时打开选择器：这一次读拿到的是旧的那一位。
    await act(async () => {
      result.current.onOpen?.();
    });
    // 写先落地——芯片这时说的是用户选的那个。
    await act(async () => {
      landWrite();
    });
    // 那次读现在才回话。
    await act(async () => {
      answerRead();
    });

    expect(result.current.summoned).toEqual({ provider: '@fixture/roster', id: 'beta' });
  });
});
