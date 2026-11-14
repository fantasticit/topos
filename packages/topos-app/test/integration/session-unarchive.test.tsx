/**
 * **归档之后的那次撤销。**
 *
 * 入口只有「设置 → 已归档任务」一处（用户裁决，见 `topos-archived-tasks/design.md` 的 v2），
 * 所以归档那一刻的提示条要同时做两件事：说出这条任务去了哪里，并给一次就地撤销。
 * 撤销走的**就是恢复那条路**，不是第二条实现——两条路会在某次改动之后给出不同结果。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { unarchiveSession } from '@/app/composition/host-commands.js';
import { ArchivedToast } from '@/features/archived/ui/ArchivedToast.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

function fakeBridge(): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      return method === 'session.list-all' ? [] : { ok: true };
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

it('撤销走 session.unarchive，并带上它属于哪个工作区', async () => {
  const bridge = fakeBridge();

  await unarchiveSession(bridge, 's1', 'w1', () => undefined);

  expect(bridge.calls[0]).toEqual({
    method: 'session.unarchive',
    params: { sessionId: 's1', workspaceId: 'w1' },
  });
});

it('恢复之后重问一次会话表——列表由宿主说了算，不本地猜', async () => {
  const bridge = fakeBridge();

  await unarchiveSession(bridge, 's1', 'w1', () => undefined);

  expect(bridge.calls.map((one) => one.method)).toEqual(['session.unarchive', 'session.list-all']);
});

it('提示条上的撤销按得动', async () => {
  const undo = vi.fn();
  const user = userEvent.setup();
  render(<ArchivedToast onUndo={undo} onClose={() => undefined} />);

  await user.click(screen.getByRole('button', { name: '撤销归档' }));

  await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
});
