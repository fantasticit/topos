import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceHeader } from '@/app/composition/AssistantWorkbar.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

describe('对话标题到工作区文件浏览器', () => {
  it('标题入口打开当前工作区根目录并可关闭', async () => {
    const call = vi.fn(async () => ({ entries: [], nextOffset: null }));
    render(
      <WorkspaceHeader
        connected
        current={{ sessionId: 's1', preview: '当前对话' }}
        bridge={{ call } as unknown as HostBridge}
        port={undefined}
        navigation={{
          state: {
            ...initialState(),
            route: 'transcript',
            currentSessionId: 's1',
            workspaceId: 'w1',
          },
          dispatch: vi.fn(),
          models: [],
        }}
        onWorkspace={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '浏览工作区文件' }));
    expect(await screen.findByRole('dialog', { name: '工作区文件' })).not.toBeNull();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('workspace.browser.list', {
        workspaceId: 'w1',
        path: '',
        offset: 0,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: '关闭文件浏览器' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '工作区文件' })).toBeNull());
  });

  it('离开对话后关闭文件浏览器，返回时不自动重开', async () => {
    const call = vi.fn(async () => ({ entries: [], nextOffset: null }));
    const bridge = { call } as unknown as HostBridge;
    const state = {
      ...initialState(),
      route: 'transcript' as const,
      currentSessionId: 's1',
      workspaceId: 'w1',
    };
    const common = {
      connected: true,
      current: { sessionId: 's1' },
      bridge,
      port: undefined,
      onWorkspace: vi.fn(),
    };
    const { rerender } = render(
      <WorkspaceHeader {...common} navigation={{ state, dispatch: vi.fn(), models: [] }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '浏览工作区文件' }));
    expect(await screen.findByRole('dialog', { name: '工作区文件' })).not.toBeNull();

    rerender(
      <WorkspaceHeader
        {...common}
        navigation={{ state: { ...state, route: 'library' }, dispatch: vi.fn(), models: [] }}
      />,
    );
    expect(screen.queryByRole('dialog', { name: '工作区文件' })).toBeNull();
    rerender(<WorkspaceHeader {...common} navigation={{ state, dispatch: vi.fn(), models: [] }} />);
    expect(screen.queryByRole('dialog', { name: '工作区文件' })).toBeNull();
  });
});
