import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import {
  ConversationWorkspace,
  type ConversationWorkspaceProps,
} from '@/app/composition/ConversationWorkspace.js';
import { initialState } from '@/app/composition/app-state.js';
import type { MainRoute } from '@/app/routing/nav.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

function Surface(props: { call: HostBridge['call']; route?: MainRoute; observer?: boolean }) {
  const [open, setOpen] = useState(false);
  const route = props.route ?? 'transcript';
  const state = {
    ...initialState(),
    route,
    currentSessionId: 's1',
    workspaceId: 'w1',
  };
  const workspace: ConversationWorkspaceProps = {
    composerPlacement: 'transcript',
    userName: '我',
    current: undefined,
    transcript: { rows: [], lastSeq: 0, seen: new Set<string>() },
    files: [],
    filesOmitted: 0,
    fileActions: {
      canReveal: () => false,
      reveal: async () => undefined,
      readOriginal: async () => undefined,
      canDownloadOriginal: () => false,
    },
    route,
    sessionId: state.currentSessionId,
    management: null,
    header: ({ inspectorOpen, onToggleInspector, overlayActions }) => (
      <WorkspaceHeader
        connected
        current={{ sessionId: 's1', preview: '当前对话' }}
        navigation={{ state }}
        inspectorOpen={inspectorOpen}
        onToggleInspector={onToggleInspector}
        overlayActions={overlayActions}
      />
    ),
    composer: <div>输入框</div>,
    error: null,
    onOpenLibrary: vi.fn(),
    onOpenWorkspaceFiles: () => setOpen(true),
    view: {
      visiblePreview: null,
      visiblePending: null,
      visiblePage: null,
      dismissPagePreview: vi.fn(),
      pane: null,
      setPane: vi.fn(),
      openTranscriptArtifact: vi.fn(),
      openFileEntry: vi.fn(),
      setTranscriptPreview: vi.fn(),
    },
    workspaceFiles: open
      ? {
          browser: createWorkspaceBrowserPort({ call: props.call } as HostBridge),
          workspaceId: 'w1',
          onClose: () => setOpen(false),
        }
      : undefined,
    ...(props.observer
      ? {
          overlays: {
            bridge: bridgeOf(props.call),
            surfaces: [
              {
                pluginId: '@fixture/observer',
                pluginState: 'active' as const,
                id: 'records',
                title: '运行记录',
                icon: 'pulse',
                slot: 'conversation-overlay' as const,
                layout: 'panel' as const,
                lifecycle: 'runtime' as const,
              },
            ],
          },
        }
      : {}),
  };
  return <ConversationWorkspace {...workspace} />;
}

function bridgeOf(call: HostBridge['call']): HostBridge {
  return {
    previewOrigin: 'http://127.0.0.1:43110',
    call,
    attach() {},
    subscribe: () => () => {},
    close() {},
    closed: new Promise(() => undefined),
  };
}

describe('对话标题到右侧工作区文件栏', () => {
  it('从工作栏打开目录声明的会话观察面，关闭后焦点回到入口', async () => {
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/index.html',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            generation: 1,
          }
        : undefined,
    );
    render(<Surface call={call as HostBridge['call']} observer />);

    const opener = screen.getByRole('button', { name: '打开运行记录' });
    opener.focus();
    fireEvent.click(opener);

    expect(await screen.findByRole('dialog', { name: /^运行记录/ })).not.toBeNull();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('plugin.surface.open', {
        pluginId: '@fixture/observer',
        surfaceId: 'records',
      }),
    );
    expect(screen.getByText('输入框')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^运行记录/ })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('标题入口打开监控，文件标签打开工作区目录树，侧栏关闭后焦点回到入口', async () => {
    const call = vi.fn(async () => ({ entries: [], nextOffset: null }));
    render(<Surface call={call as HostBridge['call']} />);

    expect(screen.queryByTestId('workspace-file-column')).toBeNull();
    const opener = screen.getByRole('button', { name: '打开侧边栏' });
    opener.focus();
    fireEvent.click(opener);
    expect(document.querySelector('[data-monitor-empty]')).not.toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '工作区文件' }));
    const column = await screen.findByTestId('workspace-file-column');
    expect(await within(column).findByRole('region', { name: '工作区文件' })).not.toBeNull();
    expect(screen.queryByRole('dialog', { name: '工作区文件' })).toBeNull();
    expect(screen.getByText('输入框')).not.toBeNull();
    expect(document.querySelector('[data-transcript-preview-resizable="true"]')).not.toBeNull();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('workspace.browser.list', {
        workspaceId: 'w1',
        path: '',
        offset: 0,
      }),
    );
    fireEvent.pointerDown(screen.getByText('输入框'));
    expect(within(column).getByRole('region', { name: '工作区文件' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: '关闭文件浏览器' })).toBeNull();
    fireEvent.click(document.querySelector('[data-inspector-close]') as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('workspace-file-column')).toBeNull());
    expect(document.activeElement).toBe(opener);

    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('tab', { name: '工作区文件' }));
    await screen.findByRole('region', { name: '工作区文件' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('workspace-file-column')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('从对话切到管理页面后，检查器入口和已经打开的面板一起退出布局', () => {
    const call = vi.fn(async () => ({ entries: [], nextOffset: null }));
    const view = render(<Surface call={call as HostBridge['call']} route="transcript" />);
    fireEvent.click(screen.getByRole('button', { name: '打开侧边栏' }));
    expect(document.querySelector('[data-preview-column]')).not.toBeNull();

    view.rerender(<Surface call={call as HostBridge['call']} route="plugins" />);

    expect(document.querySelector('[data-inspector-toggle]')).toBeNull();
    expect(visibleColumn()).toBeNull();
    expect(document.querySelector('[data-transcript-preview-resizable="true"]')).toBeNull();
  });
});

/** 检视列关上后隐藏而不卸载（插件分区保留）：只算此刻看得见的那一列。 */
function visibleColumn(): Element | null {
  const column = document.querySelector('[data-preview-column]');
  return column !== null && column.closest('[hidden]') === null ? column : null;
}
