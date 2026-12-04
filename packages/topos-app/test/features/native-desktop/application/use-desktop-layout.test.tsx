import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDesktopLayout } from '@/features/native-desktop/index.js';

afterEach(cleanup);
describe('布局保存与恢复', () => {
  it('恢复既有工作面，连续调节按最新修订串行保存，重置关闭工作面', async () => {
    let revision = 3;
    const root = { kind: 'split', axis: 'x', ratios: [0.5, 0.5] };
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'desktop.layout.read') {
        return { revision, root };
      }
      expect(params?.expectedRevision).toBe(revision);
      return { revision: ++revision, root: method.endsWith('.reset') ? null : params?.root };
    });
    const open = vi.fn();
    const close = vi.fn();
    const { result } = renderHook(() =>
      useDesktopLayout({ call, sessionId: 'current', enabled: true, open, close }),
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(open).toHaveBeenCalledOnce();
    act(() => {
      result.current.saveRatio(350, 1000);
      result.current.saveRatio(400, 1000);
    });
    await waitFor(() => expect(revision).toBe(5));
    expect(call).toHaveBeenCalledWith('desktop.layout.save', {
      expectedRevision: 4,
      root: {
        kind: 'split',
        axis: 'x',
        ratios: [0.6, 0.4],
        children: [
          { kind: 'pane', surfaceRef: 'conversation' },
          { kind: 'pane', surfaceRef: 'task-workspace' },
        ],
      },
    });
    act(() => result.current.reset());
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(revision).toBe(6);
  });
});

it('关闭自动展开时仍读取布局与比例，用户分屏操作继续可用', async () => {
  const root = { kind: 'split', axis: 'x', ratios: [0.6, 0.4] };
  const call = vi.fn(async () => ({ revision: 1, root }));
  const open = vi.fn();
  const { result } = renderHook(() =>
    useDesktopLayout({
      call,
      sessionId: 'identity-session',
      enabled: true,
      open,
      close: vi.fn(),
      restoreOpen: false,
    }),
  );
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(open).not.toHaveBeenCalled();
  act(() => result.current.split());
  await waitFor(() => expect(open).toHaveBeenCalledOnce());
});

it('保存布局时切换任务，成功响应的修订继续用于下一次窗口布局保存', async () => {
  let revision = 3;
  let release: (() => void) | undefined;
  const expected: unknown[] = [];
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'desktop.layout.read') {
      return { revision, root: null };
    }
    expected.push(params?.expectedRevision);
    if (params?.expectedRevision !== revision) {
      throw new Error('布局修订冲突');
    }
    revision += 1;
    if (expected.length === 1) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return { revision, root: params?.root };
  });
  const { result, rerender } = renderHook(
    ({ sessionId }) =>
      useDesktopLayout({ call, sessionId, enabled: true, open: vi.fn(), close: vi.fn() }),
    { initialProps: { sessionId: 'first' } },
  );
  await waitFor(() => expect(result.current.ready).toBe(true));
  act(() => result.current.saveRatio(350, 1000));
  await waitFor(() => expect(release).toBeDefined());
  rerender({ sessionId: 'second' });
  await act(async () => release?.());
  await waitFor(() => expect(result.current.ready).toBe(true));
  act(() => result.current.saveRatio(400, 1000));
  await waitFor(() => expect(expected).toHaveLength(2));
  expect(expected).toEqual([3, 4]);
  await waitFor(() => expect(revision).toBe(5));
});
