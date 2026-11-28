// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TerminalPane } from '@/surface/terminal-workspace.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('输入与中断绑定当前任务和终端代，不重复启动', async () => {
  const descriptor = {
    id: 'terminal',
    generation: 'generation',
    workspaceId: 'workspace',
    sessionId: 'session',
    state: 'running',
  };
  const callControl = vi.fn(async (method: string) => {
    if (method === 'terminal.list') {
      return [];
    }
    if (method === 'terminal.preferences.read') {
      return { document: null, shells: [{ id: 'sh', command: '/bin/sh' }] };
    }
    if (method === 'terminal.read') {
      return { ...descriptor, chunks: [], sequence: 0, gap: false };
    }
    return descriptor;
  });
  render(
    <TerminalPane
      client={
        {
          call: vi.fn(async () => ({ authorized: true })),
          callControl,
          report: vi.fn(async () => undefined),
        } as unknown as PluginSurfaceClient
      }
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="session"
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '需要授权 · 允许在工作区执行命令' }));
  const input = await screen.findByRole('textbox', { name: '终端输入' });
  fireEvent.change(input, { target: { value: 'pwd' } });
  fireEvent.click(screen.getByRole('button', { name: '发送输入' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('terminal.write', {
      workspaceId: 'workspace',
      sessionId: 'session',
      id: 'terminal',
      generation: 'generation',
      text: 'pwd\r',
    }),
  );
  await waitFor(() => expect(input).toHaveProperty('value', ''));
});

it.each([false, true])('必须经用户授权后才启动终端：%s', async (authorized) => {
  const descriptor = {
    id: 'terminal',
    generation: 'generation',
    workspaceId: 'workspace',
    sessionId: 'session',
    state: 'running',
  };
  const call = vi.fn(async () => ({ authorized }));
  const callControl = vi.fn(async (method: string) => {
    if (method === 'terminal.list') {
      return [];
    }
    if (method === 'terminal.preferences.read') {
      return {
        document: { value: { shellId: 'bash' } },
        shells: [
          { id: 'sh', command: '/bin/sh' },
          { id: 'bash', command: '/bin/bash' },
        ],
      };
    }
    if (method === 'terminal.read') {
      return { ...descriptor, chunks: [], sequence: 0, gap: false };
    }
    return descriptor;
  });
  const { container } = render(
    <TerminalPane
      client={
        {
          call,
          callControl,
          report: vi.fn(async () => undefined),
        } as unknown as PluginSurfaceClient
      }
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="session"
    />,
  );
  await waitFor(() => expect(callControl).toHaveBeenCalledWith('terminal.list'));
  expect(call).not.toHaveBeenCalled();
  expect(callControl.mock.calls.some(([method]) => method === 'terminal.open')).toBe(false);
  fireEvent.click(container.querySelector('button')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('process-grants.authorize', {
      requests: [{ requestId: 'interactive', executableId: 'shell-bash', command: '/bin/bash' }],
    }),
  );
  await waitFor(() =>
    expect(callControl.mock.calls.some(([method]) => method === 'terminal.open')).toBe(authorized),
  );
});
