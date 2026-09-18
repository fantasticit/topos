import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useInspectedTask } from '@/features/external-agent/application/use-inspected-task.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);
it('详情关闭时不订阅或请求，关闭后已排队的回调不继续查询', async () => {
  const task = { id: 'task', revision: 1 } as ExternalTaskView;
  let changed!: () => void;
  const unsubscribe = vi.fn();
  const watch = vi.fn((_session: string, listener: () => void) => {
    changed = listener;
    return unsubscribe;
  });
  const inspect = vi.fn(async () => task);
  const port = { watch, inspect } as unknown as ExternalAgentPort;
  const view = renderHook(({ open }) => useInspectedTask(port, 'owner', task, open), {
    initialProps: { open: false },
  });
  expect(watch).not.toHaveBeenCalled();
  await act(async () => view.result.current.refresh());
  expect(inspect).not.toHaveBeenCalled();
  view.rerender({ open: true });
  act(() => changed());
  await waitFor(() => expect(inspect).toHaveBeenCalledTimes(1));
  view.rerender({ open: false });
  act(() => changed());
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(inspect).toHaveBeenCalledTimes(1);
});
