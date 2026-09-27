import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  useStandalonePetSync,
  type StandalonePetSyncSnapshot,
} from '@/features/conversation/application/use-standalone-pet-sync.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('独立桌宠窗口同步', () => {
  it('主窗口直接驱动原生窗口显隐，不依赖隐藏 WebView 自己唤醒', async () => {
    const setVisible = vi.fn(async () => true);
    const { rerender } = renderHook(
      ({ visible }: { visible: boolean }) =>
        useStandalonePetSync(visible, 'mai-senpai', 1, [], undefined, {
          channelName: 'topos-pet-test',
          writeSnapshot: () => undefined,
          setVisible,
        }),
      { initialProps: { visible: false } },
    );

    await waitFor(() => expect(setVisible).toHaveBeenLastCalledWith(false));
    act(() => rerender({ visible: true }));
    await waitFor(() => expect(setVisible).toHaveBeenLastCalledWith(true));
  });

  it('用户目录为空时仍把选中的内置动画宠物写入快照', async () => {
    const snapshots: StandalonePetSyncSnapshot[] = [];

    renderHook(() =>
      useStandalonePetSync(true, 'mai-senpai', 1, [], undefined, {
        channelName: 'topos-pet-test',
        writeSnapshot: (snapshot) => snapshots.push(snapshot),
      }),
    );

    await waitFor(() => {
      expect(snapshots.at(-1)?.pet).toMatchObject({
        id: 'mai-senpai',
        origin: 'builtin',
      });
    });
  });

  it('阶段变化只广播轻量快照，不重复克隆大型宠物资源', async () => {
    const messages: StandalonePetSyncSnapshot[] = [];
    const channels: Array<{ onmessage: ((event: MessageEvent) => void) | null }> = [];
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        onmessage: ((event: MessageEvent) => void) | null = null;
        constructor() {
          channels.push(this);
        }
        close() {}
        postMessage(value: StandalonePetSyncSnapshot) {
          messages.push(value);
        }
      },
    );
    const { rerender } = renderHook(
      ({ phase }: { phase: 'running' | 'error' }) =>
        useStandalonePetSync(true, 'mai-senpai', 1, [], phase, {
          channelName: 'topos-pet-test',
          writeSnapshot: () => undefined,
        }),
      { initialProps: { phase: 'running' as 'running' | 'error' } },
    );
    await waitFor(() => expect(messages.at(-1)?.pet?.id).toBe('mai-senpai'));
    act(() => rerender({ phase: 'error' }));
    await waitFor(() => expect(messages.at(-1)?.phase).toBe('error'));
    expect(messages.at(-1)?.pet).toBeUndefined();
    channels[0]?.onmessage?.({ data: { type: 'asset-request' } } as MessageEvent);
    expect(messages.at(-1)?.pet?.id).toBe('mai-senpai');
  });

  it('独立窗口关闭请求会灌回主应用显隐状态', async () => {
    const channels: Array<{ onmessage: ((event: MessageEvent) => void) | null }> = [];
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        onmessage: ((event: MessageEvent) => void) | null = null;
        constructor() {
          channels.push(this);
        }
        close() {}
        postMessage() {}
      },
    );
    const visibility: boolean[] = [];

    renderHook(() =>
      useStandalonePetSync(
        true,
        'mai-senpai',
        1,
        [],
        undefined,
        { channelName: 'topos-pet-test', writeSnapshot: () => undefined },
        (visible) => visibility.push(visible),
      ),
    );
    channels[0]?.onmessage?.({
      data: { type: 'visibility-request', visible: false },
    } as MessageEvent);

    expect(visibility).toEqual([false]);
  });
});
