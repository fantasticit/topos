import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceHeader } from '@/app/composition/AssistantWorkbar.js';
import {
  ConversationWorkspace,
  type ConversationWorkspaceProps,
} from '@/app/composition/ConversationWorkspace.js';
import { initialState } from '@/app/composition/app-state.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

function Surface(props: { call: HostBridge['call'] }) {
  const [open, setOpen] = useState(false);
  const state = {
    ...initialState(),
    route: 'transcript' as const,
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
    route: 'transcript',
    sessionId: state.currentSessionId,
    management: null,
    header: (
      <WorkspaceHeader
        connected
        current={{ sessionId: 's1', preview: '当前对话' }}
        port={undefined}
        navigation={{ state, dispatch: vi.fn(), models: [] }}
        onWorkspace={vi.fn()}
        onOpenFiles={() => setOpen((value) => !value)}
      />
    ),
    composer: <div>输入框</div>,
    error: null,
    onOpenLibrary: vi.fn(),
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
  };
  return <ConversationWorkspace {...workspace} />;
}

describe('对话标题到右侧工作区文件栏', () => {
  it('入口在对话右侧打开目录树，点击对话不关闭', async () => {
    const call = vi.fn(async () => ({ entries: [], nextOffset: null }));
    render(<Surface call={call as HostBridge['call']} />);

    const opener = screen.getByRole('button', { name: '浏览工作区文件' });
    opener.focus();
    fireEvent.click(opener);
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
    fireEvent.click(screen.getByRole('button', { name: '关闭文件浏览器' }));
    await waitFor(() => expect(screen.queryByTestId('workspace-file-column')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});
