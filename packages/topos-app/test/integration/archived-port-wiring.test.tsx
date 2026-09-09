/**
 * **归档端口的接线：恢复一条任务之后，任务列表要真的被重拉一次。**
 *
 * 端口自己的用例只能验"招呼了"，验不了"招呼的那一声接到了哪里"。而这个洞当初正是靠
 * 端到端才抓到的：归档页恢复成功，宿主那边也确实恢复了，侧边栏却纹丝不动——它是另一份
 * 状态，只有 `session.list` 回来才会变。
 *
 * `dispatch` 现在是必填参数，所以"忘了接"是一个编译错误；这个文件守的是另一半：
 * **接上的那根线通到了正确的地方**（`session.list` + `hydrate`），而不是接到了别处。
 */
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { LiveAction } from '@/app/composition/live-state.js';
import { useSettingsPorts } from '@/app/composition/use-settings-ports.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge() {
  const calls: string[] = [];
  return {
    calls,
    call: vi.fn(async (method: string) => {
      calls.push(method);
      return method === 'session.list' ? [] : { ok: true };
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never as HostBridge & { calls: string[] };
}

it('恢复走完之后重拉任务列表，并把它灌回界面', async () => {
  const bridge = fakeBridge();
  const actions: LiveAction[] = [];
  const { result } = renderHook(() =>
    useSettingsPorts(bridge, 'w1', (action: LiveAction) => actions.push(action)),
  );

  await result.current.archived!.unarchive({ sessionId: 's1', workspaceId: 'w1' });

  expect(bridge.calls).toEqual(['session.unarchive', 'session.list']);
  // 只该有这一条：多冒一条 `error` 说明重拉那一路出了岔子，而 `toContain` 会放它过去。
  expect(actions.map((one) => one.type)).toEqual(['hydrate']);
});

it('端口的身份不随渲染变——归档页的取数挂在它上面，逐帧换身份就是每帧重取', () => {
  const bridge = fakeBridge();
  const { result, rerender } = renderHook(() => useSettingsPorts(bridge, 'w1', () => undefined));
  const first = result.current.archived;

  rerender();
  rerender();

  expect(result.current.archived).toBe(first);
});
