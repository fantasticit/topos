/**
 * **落盘那个效应不许自己转起来。**
 *
 * `useTeamPicker` 里"把会话建出来之前选的团队落下去"那一支曾经把 `onError` 放进依赖
 * 数组，而调用方（`App.tsx` 的 `reportTo(dispatchLive)`）每次渲染都新造一个闭包，
 * 且它一被调用就 dispatch 一次 → 整棵树再渲染一遍。于是：
 *
 *   落盘抛 → onError → dispatch → 重渲染 → 新闭包 → 依赖变 → 效应重跑 → 再落一次
 *
 * `pendingTeam` 在失败路径上从来不清，这个环没有出口。实测 300ms 内发出 2265 次
 * `team.select`——界面卡死、宿主被打，而屏幕上只有一条错误提示。
 *
 * 触发条件不是极端情形：选了一个宿主上不存在的团队（`team-rpc.ts` 抛 `TEAM_NOT_FOUND`）、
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

import type { HostBridge } from '@/host-bridge.js';
import { useTeamPicker } from '@/use-team-picker.js';

import { createFakeHost } from './fake-host.js';

afterEach(() => {
  cleanup();
});

interface HostParts {
  readonly bridge: HostBridge;
  readonly calls: readonly { method: string; params?: Record<string, unknown> | undefined }[];
}

/** `team.select` 一律拒绝——宿主上没有这个团队时 `team-rpc.ts` 就是这么答的。 */
function rejectingHost(current: string | null): HostParts {
  const inner = createFakeHost();
  const calls: { method: string; params?: Record<string, unknown> | undefined }[] = [];
  return {
    calls,
    bridge: {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        calls.push({ method, params });
        if (method === 'team.list') {
          return { names: ['alpha'], builtin: [] };
        }
        if (method === 'team.current') {
          return { name: current };
        }
        if (method === 'team.select') {
          throw new Error('TEAM_NOT_FOUND');
        }
        return inner.call(method, params);
      },
    },
  };
}

/** `team.select` 永远不回话——真宿主上这对应一次慢的写。 */
function stuckHost(): HostParts {
  const inner = createFakeHost();
  const calls: { method: string; params?: Record<string, unknown> | undefined }[] = [];
  return {
    calls,
    bridge: {
      ...inner,
      async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
        calls.push({ method, params });
        if (method === 'team.list') {
          return { names: ['alpha'], builtin: [] };
        }
        if (method === 'team.current') {
          return { name: null };
        }
        if (method === 'team.select') {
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
  const picker = useTeamPicker({
    bridge: props.bridge,
    workspaceId: 'w1',
    sessionId: props.sessionId,
    onError: () => {
      props.seen.errors += 1;
      setErrors((count) => count + 1);
    },
  });
  props.seen.team = picker.currentTeam;
  props.seen.pick = (name) => picker.onPickTeam?.(name);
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
  return host.calls.filter((call) => call.method === 'team.select');
}

function newSeen(): Seen {
  return { errors: 0, team: null, pick: () => undefined };
}

describe('会话建出来之后把选好的团队落下去', () => {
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
   * 留着 `pendingTeam` 不清，那一格就永远显示一个其实没落下去的团队（而运行时一切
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
