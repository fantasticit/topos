import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReplay } from '@topos/core/observability';

import { WorkspaceHeader } from '@/app/composition/AssistantWorkbar.js';
import {
  ConversationWorkspace,
  type ConversationWorkspaceProps,
} from '@/app/composition/ConversationWorkspace.js';
import { initialState } from '@/app/composition/app-state.js';
import type { MainRoute } from '@/app/routing/nav.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

function Surface(props: {
  call: HostBridge['call'];
  route?: MainRoute;
  trajectoryLoad?: (sessionId: string) => Promise<SessionReplay>;
}) {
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
    library: [],
    libraryOmitted: 0,
    board: { topics: [], entries: [], cursor: {} },
    route,
    sessionId: state.currentSessionId,
    management: null,
    header: ({ inspectorOpen, onToggleInspector, trajectoryOpen, onToggleTrajectory }) => (
      <WorkspaceHeader
        connected
        current={{ sessionId: 's1', preview: '当前对话' }}
        port={undefined}
        navigation={{ state, dispatch: vi.fn(), models: [] }}
        onWorkspace={vi.fn()}
        inspectorOpen={inspectorOpen}
        onToggleInspector={onToggleInspector}
        {...(onToggleTrajectory === undefined ? {} : { trajectoryOpen, onToggleTrajectory })}
      />
    ),
    composer: <div>输入框</div>,
    error: null,
    onOpenLibrary: vi.fn(),
    onOpenWorkspaceFiles: () => setOpen(true),
    view: {
      visiblePreview: null,
      visiblePage: null,
      dismissPagePreview: vi.fn(),
      pane: null,
      setPane: vi.fn(),
      openTranscriptArtifact: vi.fn(),
      setTranscriptPreview: vi.fn(),
    },
    workspaceFiles: open
      ? {
          browser: createWorkspaceBrowserPort({ call: props.call } as HostBridge),
          workspaceId: 'w1',
          onClose: () => setOpen(false),
        }
      : undefined,
    ...(props.trajectoryLoad === undefined
      ? {}
      : { trajectory: { enabled: true, load: props.trajectoryLoad } }),
  };
  return <ConversationWorkspace {...workspace} />;
}

describe('对话标题到右侧工作区文件栏', () => {
  it('从工作栏打开当前会话轨迹弹窗，关闭后焦点回到入口', async () => {
    const load = vi.fn(async (): Promise<SessionReplay> => ({ events: 0, runs: [] }));
    render(<Surface call={vi.fn()} trajectoryLoad={load} />);

    expect(screen.queryByRole('tab', { name: '轨迹' })).toBeNull();
    const opener = screen.getByRole('button', { name: '打开轨迹' });
    opener.focus();
    fireEvent.click(opener);

    expect(await screen.findByRole('dialog', { name: /^轨迹/ })).not.toBeNull();
    await waitFor(() => expect(load).toHaveBeenCalledWith('s1'));
    expect(screen.getByText('输入框')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^轨迹/ })).toBeNull());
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

    view.rerender(<Surface call={call as HostBridge['call']} route="connectors" />);

    expect(document.querySelector('[data-inspector-toggle]')).toBeNull();
    expect(document.querySelector('[data-preview-column]')).toBeNull();
    expect(document.querySelector('[data-transcript-preview-resizable="true"]')).toBeNull();
  });
});
