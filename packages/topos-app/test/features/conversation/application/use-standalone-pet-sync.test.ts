import { cleanup, renderHook, waitFor } from '@testing-library/react';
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
        'xiaoda-v1',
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
