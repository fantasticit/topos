import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';

import { useTaskRowActions } from '@/app/composition/use-task-row-actions.js';
import { useUnviewedSessions } from '@/app/composition/use-unviewed-sessions.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

type OverlayConfig = { onOk?: () => unknown };
const overlays = vi.hoisted(() => [] as OverlayConfig[]);
vi.mock('@/shared/ui/AppOverlay.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/ui/AppOverlay.js')>();
  return {
    ...actual,
    confirmOverlay: (config: Parameters<typeof actual.confirmOverlay>[0]) => {
      overlays.push(config as OverlayConfig);
      return actual.confirmOverlay(config);
    },
  };
});

afterEach(cleanup);

const session: UiSession = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] };

function bridgeOf(answers: Record<string, unknown> = {}) {
  const calls: { method: string; params: unknown }[] = [];
  const bridge = {
    call: vi.fn(async (method: string, params?: unknown) => {
      calls.push({ method, params });
      if (method === 'session.list-all') {
        return [];
      }
      return answers[method] ?? {};
    }),
    subscribe: () => () => undefined,
  } as unknown as HostBridge;
  return { bridge, calls };
}

it('U19 改名带上宿主的版本号；置顶走组织偏好的 CAS', async () => {
  const { bridge, calls } = bridgeOf({
    'session.metadata': { revision: 4 },
    'task.organize.get': { revision: 7 },
  });
  const { result } = renderHook(() => useTaskRowActions(bridge, 'w', vi.fn()));
  await result.current!.rename!(session, '新名字');
  expect(calls.find((one) => one.method === 'session.rename')?.params).toEqual({
    workspaceId: 'w',
    sessionId: 's',
    title: '新名字',
    expectedRevision: 4,
  });
  await result.current!.setPinned!(session, true);
  expect(calls.find((one) => one.method === 'task.organize.patch')?.params).toEqual({
    workspaceId: 'w',
    sessionId: 's',
    expectedRevision: 7,
    patch: { pinned: true },
  });
});

it('U19 删除先确认；确认后先归档（运行中的先停）再永久删除，取消则什么都不做', async () => {
  const { bridge, calls } = bridgeOf();
  const { result } = renderHook(() => useTaskRowActions(bridge, 'w', vi.fn()));
  result.current!.remove!(session);
  const cancel = await waitFor(() => {
    const button = document.querySelector<HTMLElement>('.ant-modal-confirm-btns button');
    expect(button).not.toBeNull();
    return button!;
  });
  // 默认焦点在「取消」。
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  fireEvent.click(cancel);
  expect(calls.some((one) => one.method === 'session.archive')).toBe(false);
  // 确认路径直接走同一份确认配置的 onOk：确认框第二次开合的 DOM 节点在整套并跑时不稳定。
  const confirmed = overlays.at(-1)!;
  await confirmed.onOk?.();
  expect(calls.map((one) => one.method).filter((m) => m.startsWith('session.'))).toEqual([
    'session.archive',
    'session.delete-archived',
    'session.list-all',
  ]);
}, 20_000);

it('U18 角标跟随未查看数量；标为已读后计数回落、为 0 时撤掉', async () => {
  const invoke = vi.fn(async () => undefined);
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke };
  try {
    const viewing = new Set<string>();
    const running: readonly UiSession[] = [{ ...session, phase: 'running' }];
    const { result, rerender } = renderHook(
      ({ sessions }: { sessions: readonly UiSession[] }) =>
        useUnviewedSessions(sessions, viewing, true),
      { initialProps: { sessions: running } },
    );
    rerender({ sessions: [session] });
    await waitFor(() => expect(result.current.unviewed.has('s')).toBe(true));
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith('desktop_set_badge', { count: 1 }));
    result.current.markRead('s');
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith('desktop_set_badge', { count: 0 }));
  } finally {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  }
});
