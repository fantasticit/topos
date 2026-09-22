// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useAutomation } from '@/surface/application/use-automation.js';
import type { AutomationService } from '@/surface/model/automation-service.js';
import { emptyAutomation } from '@/surface/model/automation-view.js';

afterEach(() => vi.useRealTimers());

it('手动提交期间挡住重复点击，成功后重新读取；失败保留可见原因', async () => {
  let complete!: () => void;
  const pending = new Promise<string>((resolve) => {
    complete = () => resolve('manual:one');
  });
  const load = vi.fn(async () => emptyAutomation());
  const runNow = vi
    .fn()
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(new Error('SUBMIT_FAILED'));
  const service = {
    load,
    runNow,
    read: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    newTaskId: () => 'new',
    timeZone: () => 'UTC',
  } as unknown as AutomationService;
  const onSnapshot = vi.fn();
  const hook = renderHook(() => useAutomation(service, true, emptyAutomation(), onSnapshot, []));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1));

  act(() => {
    hook.result.current.onRunNow?.('daily');
    hook.result.current.onRunNow?.('daily');
  });
  expect(runNow).toHaveBeenCalledTimes(1);
  expect(hook.result.current.runningTaskId).toBe('daily');

  await act(async () => complete());
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(hook.result.current.runningTaskId).toBeUndefined();

  act(() => hook.result.current.onRunNow?.('daily'));
  await waitFor(() => expect(hook.result.current.actionError).not.toBe(''));
  expect(runNow).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(hook.result.current.actionError).not.toBe('');
});

it('提交后继续读取，直到本次执行出现最终状态', async () => {
  vi.useFakeTimers();
  const claimed = {
    ...emptyAutomation(),
    tasks: [{ taskId: 'daily' }] as never,
    runs: [
      {
        taskId: 'daily',
        taskName: '每日汇总',
        windowKey: 'manual:one',
        at: 1,
        status: 'claimed' as const,
      },
    ],
  };
  const finished = { ...claimed, runs: [{ ...claimed.runs[0]!, status: 'succeeded' as const }] };
  const load = vi
    .fn()
    .mockResolvedValueOnce(emptyAutomation())
    .mockResolvedValueOnce(claimed)
    .mockResolvedValueOnce(finished);
  const service = {
    load,
    runNow: vi.fn(async () => 'manual:one'),
  } as unknown as AutomationService;
  const onSnapshot = vi.fn();
  const hook = renderHook(() => useAutomation(service, true, emptyAutomation(), onSnapshot, []));
  await act(async () => Promise.resolve());

  await act(async () => hook.result.current.onRunNow?.('daily'));
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(onSnapshot).toHaveBeenLastCalledWith(finished);
  expect(load).toHaveBeenCalledTimes(3);
});

it('任务删除后停止轮询已无法列出的运行记录', async () => {
  vi.useFakeTimers();
  const load = vi.fn().mockResolvedValue(emptyAutomation());
  const service = { load, runNow: vi.fn(async () => 'manual:one') } as unknown as AutomationService;
  const hook = renderHook(() => useAutomation(service, true, emptyAutomation(), vi.fn(), []));
  await act(async () => Promise.resolve());
  await act(async () => hook.result.current.onRunNow?.('daily'));
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(load).toHaveBeenCalledTimes(2);
});
