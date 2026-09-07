import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { useExternalWorkflow } from '@/app/composition/use-external-workflow.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

it('无主模型时从应用新建外部会话，执行引擎与目录经正式会话接口传给宿主', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === 'external-agent.list') {
      return {
        profiles: [
          { id: 'codex', provider: 'codex', name: 'Codex', command: 'codex', enabled: true },
        ],
      };
    }
    if (method === 'session.create') {
      return {
        sessionId: 'external',
        workspaceId: 'workspace',
        phase: 'idle',
        engine: { agent: 'codex', project: 'D:/project' },
      };
    }
    return { id: 'workspace', workspaceId: 'workspace', name: '工作空间' };
  });
  const dispatchLive = vi.fn();
  const hook = renderHook(() =>
    useExternalWorkflow({
      bridge: { call } as unknown as HostBridge,
      capabilities: [{ id: 'external-agent', enabled: true }],
      state: { ...initialState(), workspaceId: 'workspace' },
      current: undefined,
      sessions: [],
      workspaces: [{ id: 'workspace', name: '工作空间' }],
      dispatch: vi.fn(),
      dispatchLive,
      onNativeNew: vi.fn(),
    }),
  );
  act(() => hook.result.current.start());
  render(<>{hook.result.current.dialog}</>);
  await screen.findByRole('option', { name: 'Codex' });
  fireEvent.change(screen.getByLabelText('执行引擎'), { target: { value: 'codex' } });
  fireEvent.change(screen.getByLabelText('项目目录'), { target: { value: 'D:/project' } });
  fireEvent.change(screen.getByLabelText('任务内容'), { target: { value: '执行任务' } });
  await userEvent.click(screen.getByRole('button', { name: '创建会话' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('session.create', {
      workspaceId: 'workspace',
      engine: { agent: 'codex', project: 'D:/project' },
    }),
  );
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      'session.submit',
      expect.objectContaining({ sessionId: 'external', text: '执行任务' }),
    ),
  );
  expect(dispatchLive).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'put-session',
      session: expect.objectContaining({ engine: { agent: 'codex', project: 'D:/project' } }),
    }),
  );
  expect(call.mock.calls.some(([method]) => method.startsWith('model.'))).toBe(false);
});
