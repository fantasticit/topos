/**
 * **归档端口的接线：恢复一条任务之后，任务列表要真的被重拉一次。**
 *
 * 端口自己的用例只能验"招呼了"，验不了"招呼的那一声接到了哪里"。而这个洞当初正是靠
 * 端到端才抓到的：归档页恢复成功，宿主那边也确实恢复了，侧边栏却纹丝不动——它是另一份
 * 状态，需要重新读取全局会话清单才会更新。
 *
 * `dispatch` 现在是必填参数，所以"忘了接"是一个编译错误；这个文件守的是另一半：
 * 恢复时保留其他工作区的运行会话。
 */
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { emptyLive, reduceLive, type LiveAction } from '@/app/composition/live-state.js';
import { useSettingsPorts } from '@/app/composition/use-settings-ports.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const running = { sessionId: 'running', workspaceId: 'w2', phase: 'running' } as const;
const restored = { sessionId: 's1', workspaceId: 'w1', phase: 'idle' } as const;

function fakeBridge() {
  return {
    call: vi.fn(async (method: string) => {
      if (method === 'session.list-all') {
        return [restored, running];
      }
      if (method === 'session.list') {
        return [restored];
      }
      return { ok: true };
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never as HostBridge;
}

it('恢复归档任务后保留其他工作区正在运行的任务', async () => {
  const bridge = fakeBridge();
  let live: ReturnType<typeof emptyLive> = {
    ...emptyLive(),
    sessions: [{ ...running, pendingRequests: [] }],
  };
  const { result } = renderHook(() =>
    useSettingsPorts(bridge, 'w1', (action: LiveAction) => {
      live = reduceLive(live, action);
    }),
  );

  await result.current.archived!.unarchive({ sessionId: 's1', workspaceId: 'w1' });

  await waitFor(() =>
    expect(live.sessions).toEqual([
      expect.objectContaining(restored),
      expect.objectContaining(running),
    ]),
  );
});

it('端口的身份不随渲染变——归档页的取数挂在它上面，逐帧换身份就是每帧重取', () => {
  const bridge = fakeBridge();
  const { result, rerender } = renderHook(() => useSettingsPorts(bridge, 'w1', () => undefined));
  const first = result.current.archived;

  rerender();
  rerender();

  expect(result.current.archived).toBe(first);
});
