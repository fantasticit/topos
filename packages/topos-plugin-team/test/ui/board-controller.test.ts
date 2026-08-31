import { describe, expect, it, vi } from 'vitest';
import { createBoardController } from '@/ui/board-controller.js';

describe('插件黑板控制器', () => {
  it('按会话读取当前团队，切换scope后旧结果失效，释放停止通知', async () => {
    let resolveOld: ((value: unknown) => void) | undefined;
    const call = vi.fn(async (_method: string, params?: Record<string, unknown>) =>
      params?.sessionId === 'old'
        ? new Promise((resolve) => {
            resolveOld = resolve;
          })
        : {
            topics: ['new'],
            entries: [{ seq: 1, by: 'a', topic: 'new', content: 'result', at: 1 }],
          },
    );
    const board = createBoardController({ call });
    const listener = vi.fn();
    board.subscribe(listener);
    const old = board.setScope('w', 'old');
    await board.setScope('w', 'new');
    resolveOld?.({ topics: ['old'], entries: [] });
    await old;
    expect(call).toHaveBeenCalledWith('@topos/plugin-team.board-read', {
      workspaceId: 'w',
      sessionId: 'new',
    });
    expect(board.snapshot().entries[0]?.topic).toBe('new');
    const count = listener.mock.calls.length;
    board.dispose();
    await board.refresh();
    expect(listener).toHaveBeenCalledTimes(count);
  });
});
