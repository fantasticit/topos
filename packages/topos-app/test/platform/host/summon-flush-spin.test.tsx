import { createLaunchpadService } from '@/features/launchpad/data/launchpad-service.js';
import { useMemo } from 'react';
/**
 * **落盘那个效应不许自己转起来。**
 *
 * ## 这份用例搬过一次家，搬家本身是那条修复的一部分
 *
 * 它原来钉在 `useTeamPicker` 上（`team-flush-spin.test.tsx`）。界面上「这一段带着谁」
 * 此前有**两份互不通知的缓存**——团队那一份与召唤那一份读的是宿主同一个字段，
 * 而漂移的现象是「芯片说带着甲，`/` 里标着当前是乙」，两边都零报错。两份并作一份
 * （只剩 `useSummon`）之后，这条不变式的主人也跟着换了：**选一个团队就是召唤一个
 * 专家团**，走的是同一个待落格子、同一个落盘效应。
 *
 * `useSummon` 里"把会话建出来之前选的那一位落下去"那一支曾经把 `onError` 放进依赖
 * 数组，而调用方（`App.tsx` 的 `reportTo(dispatchLive)`）每次渲染都新造一个闭包，
 * 且它一被调用就 dispatch 一次 → 整棵树再渲染一遍。于是：
 *
 *   落盘抛 → onError → dispatch → 重渲染 → 新闭包 → 依赖变 → 效应重跑 → 再落一次
 *
 * 那个待落项在失败路径上从来不清，这个环没有出口。实测 300ms 内发出 2265 次
 * `summon.select`——界面卡死、宿主被打，而屏幕上只有一条错误提示。
 *
 * 触发条件不是极端情形：选了一个宿主上不存在的专家团（`summon-rpc.ts` 抛 `SUMMON_NOT_FOUND`）、
 * 会话被别端锁着、断线，任意一条都够。
 *
 * **成功路径上还有一条**：落盘在途期间每次重渲染都再发一次。模型流式输出时 `App`
 * 每条 delta 重渲一次，也就是每秒几十次写，而在途的旧写会盖掉用户同一时刻选的新团队。
 *
 * 判据是**发出去的 RPC 条数**，不是"没抛错"——自旋恰恰是一次都不抛的。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { useSummon } from '@/features/launchpad/application/use-summon.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { createFakeHost } from '../../fake-host.js';

afterEach(() => {
  cleanup();
});

interface HostParts {
  readonly bridge: HostBridge;
  readonly calls: readonly { method: string; params?: Record<string, unknown> | undefined }[];
}

/** `summon.select` 一律拒绝——宿主上没有这个专家团时 `summon-rpc.ts` 就是这么答的。 */
function rejectingHost(current: string | null): HostParts {
  const inner = createFakeHost();
  const calls: { method: string; params?: Record<string, unknown> | undefined }[] = [];
  return {
    calls,
    bridge: {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        calls.push({ method, params });
        if (method === 'summon.list') {
          return {
            experts: [],
            groups: [{ provider: '@fixture/roster', id: 'alpha', lead: 'lead' }],
          };
        }
        if (method === 'summon.current') {
          return {
            summoned: current === null ? null : { provider: '@fixture/roster', id: current },
          };
        }
        if (method === 'summon.select') {
          throw new Error('SUMMON_NOT_FOUND');
        }
        return inner.call(method, params);
      },
    },
  };
}

/** `summon.select` 永远不回话——真宿主上这对应一次慢的写。 */
function stuckHost(): HostParts {
  const inner = createFakeHost();
  const calls: { method: string; params?: Record<string, unknown> | undefined }[] = [];
  return {
    calls,
    bridge: {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        calls.push({ method, params });
        if (method === 'summon.list') {
          return {
            experts: [],
            groups: [{ provider: '@fixture/roster', id: 'alpha', lead: 'lead' }],
          };
        }
        if (method === 'summon.current') {
          return { summoned: null };
        }
        if (method === 'summon.select') {
          return new Promise<never>(() => undefined);
        }
        return inner.call(method, params);
      },
    },
  };
}

interface Seen {
  errors: number;
  team: string | null;
  pick: (name: string | null) => void;
}

/**
 * 调用方的真实形状：`onError` **每次渲染都是一个新闭包**，且它一被调用就引起一次
 * 重渲染（`reportTo(dispatchLive)` → `dispatchLive` → `live` 换了对象 → 整棵树重渲）。
 * 用一个稳定的 `onError` 会把这条用例变成假绿——自旋的燃料正是这个新闭包。
 */
function Harness(props: { bridge: HostBridge; sessionId: string | null; seen: Seen }) {
  const [, setErrors] = useState(0);
  const port = useSummon({
    service: useMemo(() => createLaunchpadService(props.bridge), [props.bridge]),
    workspaceId: 'w1',
    sessionId: props.sessionId,
    onError: () => {
      props.seen.errors += 1;
      setErrors((count) => count + 1);
    },
  });
  props.seen.team = port.summoned?.id ?? null;
  props.seen.pick = (name) => {
    if (name === null) {
      port.onClear?.();
      return;
    }
    port.onSummon?.({ provider: '@fixture/roster', id: name });
  };
  return null;
}

/** 推着 React 与微任务往前走若干拍。**不是墙钟等待**：每一拍只放行已经排好的回调。 */
async function pump(times: number): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function selectsOf(host: HostParts): readonly unknown[] {
  return host.calls.filter((call) => call.method === 'summon.select');
}

function newSeen(): Seen {
  return { errors: 0, team: null, pick: () => undefined };
}

describe('会话建出来之后把选好的那一位落下去', () => {
  it('落不下去时只发一次，不靠错误回调把自己喂成死循环', async () => {
    const host = rejectingHost('alpha');
    const seen = newSeen();
    const { rerender } = render(<Harness bridge={host.bridge} sessionId={null} seen={seen} />);
    await pump(2);

    // 会话还没建出来时选一个：这时落不下去，先记在本地。
    await act(async () => {
      seen.pick('beta');
    });
    // 会话建出来了——落盘就在这一拍被触发。
    rerender(<Harness bridge={host.bridge} sessionId="s1" seen={seen} />);
    await pump(20);

    expect(selectsOf(host)).toHaveLength(1);
  });

  it('落盘在途期间重渲染多少次都不再发一次——在途的旧写会盖掉新选的那个', async () => {
    const host = stuckHost();
    const seen = newSeen();
    const { rerender } = render(<Harness bridge={host.bridge} sessionId={null} seen={seen} />);
    await pump(2);
    await act(async () => {
      seen.pick('alpha');
    });
    rerender(<Harness bridge={host.bridge} sessionId="s1" seen={seen} />);
    await pump(2);

    for (let index = 0; index < 10; index += 1) {
      rerender(<Harness bridge={host.bridge} sessionId="s1" seen={seen} />);
      await pump(1);
    }

    expect(selectsOf(host)).toHaveLength(1);
  });

  /**
   * **失败之后要停在一个终点上。**
   *
   * 留着那个待落项不清，那一格就永远显示一个其实没落下去的团队（而运行时一切
   * 照旧），自动刷新也被它的护栏永久关掉。所以失败的裁决是：报错 + 把本地那个选择
   * 撤掉，屏幕回到宿主的真相——用户看得见"没成"，也看得见"那么现在带的是谁"。
   */
  it('落不下去就退回宿主的真相，不留一个永远重试的选择', async () => {
    const host = rejectingHost('alpha');
    const seen = newSeen();
    const { rerender } = render(<Harness bridge={host.bridge} sessionId={null} seen={seen} />);
    await pump(2);
    await act(async () => {
      seen.pick('beta');
    });
    rerender(<Harness bridge={host.bridge} sessionId="s1" seen={seen} />);
    await pump(20);

    expect(seen.errors).toBe(1);
    expect(seen.team).toBe('alpha');
  });
});
