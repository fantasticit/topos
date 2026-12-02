import 'antd/dist/reset.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { initialState } from '@/app/composition/app-state.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { emptyTranscript } from '@/features/conversation/model/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/ui/markdown.css';

const view = {
  visiblePreview: null,
  visiblePending: null,
  visiblePage: null,
  dismissPagePreview: () => undefined,
  pane: null,
  setPane: () => undefined,
  openTranscriptArtifact: () => undefined,
  openFileEntry: () => undefined,
  setTranscriptPreview: () => undefined,
};
const fileActions = {
  canReveal: () => false,
  reveal: async () => undefined,
  readOriginal: async () => undefined,
  canDownloadOriginal: () => false,
};
export function ConversationSwitchFixture() {
  const [target, setTarget] = useState('a');
  const [ready, setReady] = useState(true);
  const empty = new URLSearchParams(location.search).has('empty');
  const base = emptyTranscript();
  const text = target === 'a' ? 'alpha-content' : 'beta-content';
  const transcript = {
    ...base,
    rows:
      ready && !(empty && target === 'b')
        ? [{ id: target, role: 'user' as const, kind: 'text' as const, text, seq: 1, frozen: true }]
        : [],
  };
  return (
    <ConfigProvider theme={antdTheme('light')}>
      <button
        data-switch-request
        onClick={() => {
          setTarget(target === 'a' ? 'b' : 'a');
          setReady(false);
        }}
      >
        切换
      </button>
      <button data-switch-release onClick={() => setReady(true)}>
        完成加载
      </button>
      <div style={{ height: 700 }}>
        <ConversationWorkspace
          {...{ conversationReady: ready }}
          composerPlacement="transcript"
          userName="我"
          current={{ sessionId: target, workspaceId: 'w', phase: 'idle', pendingRequests: [] }}
          sessionId={target}
          workspace={{ id: 'w', name: '工作区' }}
          transcript={transcript}
          files={[]}
          filesOmitted={0}
          fileActions={fileActions}
          route="transcript"
          management={null}
          error={null}
          view={view}
          onOpenWorkspaceFiles={() => undefined}
          header={({ inspectorOpen, onToggleInspector }) => (
            <WorkspaceHeader
              connected
              current={{ sessionId: target, preview: target }}
              navigation={{
                state: {
                  ...initialState(),
                  route: 'transcript',
                  currentSessionId: target,
                  workspaceId: 'w',
                },
              }}
              inspectorOpen={inspectorOpen}
              onToggleInspector={onToggleInspector}
            />
          )}
          composer={
            <ComposerDock
              state={{
                workspaceId: 'w',
                currentSessionId: target,
                sandboxMode: 'workspace-write',
                pendingPrompt: '',
                composerSendShortcut: 'enter',
                appShortcuts: { stopGeneration: 'Escape' },
              }}
              thinking={{ value: undefined, onChange: () => undefined }}
              workspaces={[]}
              files={[]}
              models={[]}
              currentModelId={null}
              current={undefined}
              lastError=""
              placement="transcript"
              dispatch={() => undefined}
              onSend={() => undefined}
              onStop={() => undefined}
              onAnswer={() => undefined}
              onSelectWorkspace={() => undefined}
              onCreateWorkspace={() => undefined}
              onSelectModel={() => undefined}
            />
          }
        />
      </div>
    </ConfigProvider>
  );
}
const root = document.getElementById('switch-root');
if (root) {
  createRoot(root).render(<ConversationSwitchFixture />);
}
