/**
 * `useTeamPicker` 里两件事**同时发生**的那一刻：会话刚建出来。
 *
 * 这时既要去问宿主"这条会话当下带谁"（页脚那一格是常驻的，谁都没点过它也得说真话），
 * 又要把用户在会话建出来之前选的那个落下去。两次 RPC 谁先被宿主处理没有保证，而一次
 * 落在选择之前的读，回来的是旧值——它会盖掉刚落下去的选择，屏幕上用户选的团队自己
 * 消失，且没有任何一处报错。
 *
 * 这条用例用一道闸把那个顺序**钉死成最坏的那一种**（旧值最后才回来），因此它不依赖
 * 调度运气。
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
 * 一个会「读到旧值」的宿主：`team.current` 在被调用那一刻就把答案定死，但要等闸
 * 放开才回话。真宿主上这对应的是"读请求先于写请求被处理，回话却更晚到达"。
 */
function stalingHost(): {
  readonly bridge: HostBridge;
  readonly methods: readonly string[];
  release(): void;
} {
  const inner = createFakeHost();
  const methods: string[] = [];
  let selected: string | null = null;
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const bridge: HostBridge = {
    ...inner,
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      methods.push(method);
      if (method === 'team.list') {
        return { names: ['review'], builtin: [] };
      }
      if (method === 'team.current') {
        const answer = selected;
        await gate;
        return { name: answer };
      }
      if (method === 'team.select') {
        selected = (params?.name ?? null) as string | null;
        return { name: selected };
      }
      return inner.call(method, params);
    },
  };
  return {
    bridge,
    methods,
    release: () => {
      open();
    },
  };
}

describe('会话刚建出来那一刻', () => {
  it('重新问到的旧值不许盖掉刚落下去的那个选择', async () => {
    const host = stalingHost();
    const { result, rerender } = renderHook(
      (props: { sessionId: string | null }) =>
        useTeamPicker({
          bridge: host.bridge,
          workspaceId: 'w1',
          sessionId: props.sessionId,
          onError: () => undefined,
        }),
      { initialProps: { sessionId: null as string | null } },
    );

    // 会话还没建出来时选一个：这时落不下去，先记在本地。
    act(() => {
      result.current.onPickTeam?.('review');
    });
    // 会话建出来了——落盘与"重新问一次"在同一拍里被触发。
    rerender({ sessionId: 's1' });
    await waitFor(() => {
      expect(host.methods).toContain('team.select');
    });

    // 那次读现在才回话，而它读到的是选择落盘之前的旧值。
    act(() => {
      host.release();
    });

    await waitFor(() => {
      expect(result.current.currentTeam).toBe('review');
    });
    // 再驱动一拍，确认旧值没有在随后的某次 setState 里反过来把它盖掉。
    rerender({ sessionId: 's1' });
    await waitFor(() => {
      expect(result.current.currentTeam).toBe('review');
    });
  });
});
