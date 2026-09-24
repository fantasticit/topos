import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  useStandalonePetSync,
  type StandalonePetSyncSnapshot,
} from '@/features/conversation/application/use-standalone-pet-sync.js';

afterEach(cleanup);

describe('独立桌宠窗口同步', () => {
  it('用户目录为空时仍把选中的内置动画宠物写入快照', async () => {
    const snapshots: StandalonePetSyncSnapshot[] = [];
    const setVisible = vi.fn(async () => true);

    renderHook(() =>
      useStandalonePetSync(true, 'mai-senpai', 1, [], undefined, {
        channelName: 'topos-pet-test',
        setVisible,
        writeSnapshot: (snapshot) => snapshots.push(snapshot),
      }),
    );

    await waitFor(() => {
      expect(snapshots.at(-1)?.pet).toMatchObject({
        id: 'mai-senpai',
        origin: 'builtin',
      });
      expect(setVisible).toHaveBeenCalledWith(true);
    });
  });
});
