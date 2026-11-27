import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { useStorageProtection } from '@/app/composition/use-storage-protection.js';

it('窗口保护严格按序发布，任务切换不会被迟到的旧快照覆盖', async () => {
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const call = vi
    .fn()
    .mockImplementationOnce(() => first)
    .mockResolvedValue({ revision: 2 });
  const bridge = { call, closed: new Promise<void>(() => undefined) } as unknown as HostBridge;
  const report = vi.fn();
  const view = renderHook(
    ({ sessionId, complete }) =>
      useStorageProtection({
        bridge,
        workspaceId: 'one',
        sessionId,
        sessions: [],
        complete,
        report,
      }),
    { initialProps: { sessionId: 'task-a', complete: false } },
  );
  await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  view.rerender({ sessionId: 'task-b', complete: true });
  expect(call).toHaveBeenCalledTimes(1);
  await act(async () => {
    release();
    await first;
  });
  await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  const before = call.mock.calls[0]![1];
  const after = call.mock.calls[1]![1];
  expect(before.complete).toBe(false);
  expect(after.complete).toBe(true);
  expect(after.refs).toEqual([{ workspaceId: 'one', sessionId: 'task-b' }]);
  expect(after.source).toBe(before.source);
  expect(after.revision).toBeGreaterThan(before.revision);
  expect(report).not.toHaveBeenCalled();
  view.unmount();
});
