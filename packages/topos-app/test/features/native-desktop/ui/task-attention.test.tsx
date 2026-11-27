import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskAttention } from '@/features/native-desktop/index.js';

afterEach(cleanup);
describe('浮窗确认', () => {
  it('单次完整请求只消费一次凭据，结果过期后返回任务', async () => {
    const call = vi.fn(async (method: string) =>
      method.endsWith('.read')
        ? [
            {
              actionable: true,
              detail: 'pwd',
              requestRevision: 'ticket',
              actions: ['allowed-once', 'rejected'],
            },
          ]
        : { accepted: false },
    );
    const open = vi.fn();
    render(
      <TaskAttention
        call={call}
        workspaceId="workspace"
        sessionId="session"
        revision={2}
        onOpen={open}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: '允许一次' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('desktop.attention.answer', {
        requestRevision: 'ticket',
        decision: 'allowed-once',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: '允许一次' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '返回任务处理' }));
    expect(open).toHaveBeenCalledOnce();
  });
  it('不可就地处理的请求不提供授权按钮', async () => {
    const call = vi.fn(async () => [
      { actionable: false, detail: null, requestRevision: 'ticket', actions: [] },
    ]);
    render(
      <TaskAttention
        call={call}
        workspaceId="workspace"
        sessionId="session"
        revision={2}
        onOpen={vi.fn()}
      />,
    );
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: '允许一次' })).toBeNull();
  });
});
