import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MenuSummary } from '@/features/native-desktop/index.js';

afterEach(cleanup);
it('摘要打开真实任务；隐私覆盖后不保留可操作的任务标题', async () => {
  let covered = false;
  const call = vi.fn(async () => ({
    covered,
    taskCoverage: [],
    tasks: [
      { workspaceId: 'workspace', sessionId: 'task', title: '核对交付清单', state: 'running' },
    ],
    usage: { state: 'empty', tokens: null },
  }));
  const open = vi.fn();
  render(<MenuSummary call={call} onOpen={open} />);
  fireEvent.click(await screen.findByRole('button', { name: /核对交付清单/ }));
  expect(open).toHaveBeenCalledWith('workspace', 'task');
  covered = true;
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /核对交付清单/ })).toBeNull());
  expect(open).toHaveBeenCalledOnce();
});
