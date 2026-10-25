import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';

import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { initialState } from '@/app/composition/app-state.js';
import type { WorkspaceBrowserPort } from '@/features/workspaces/model/workspace-browser.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { useColorScheme } from '@/shared/theme/use-scheme.js';

import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/antd-button.css';
import 'antd/dist/reset.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
let appContent = 'export function App() {\n  return <main>Workspace files</main>;\n}\n';
let appRevision = 'gallery-file-v1';
Object.assign(window, {
  updateGalleryApp: (content: string) => {
    appContent = content;
    appRevision = `gallery-file-${String(Date.now())}`;
  },
});

const browser: WorkspaceBrowserPort = {
  async list(_workspaceId, path) {
    return {
      entries:
        path === 'src'
          ? [{ kind: 'file', name: 'App.tsx', path: 'src/App.tsx' }]
          : [
              { kind: 'directory', name: 'src', path: 'src' },
              { kind: 'directory', name: 'docs', path: 'docs' },
              { kind: 'file', name: 'config.json', path: 'config.json' },
              { kind: 'file', name: 'README.md', path: 'README.md' },
            ],
      nextOffset: null,
    };
  },
  async read(_workspaceId, path) {
    let mediaType = 'text/markdown';
    let content = '# Workspace files\n\nPreview a file in this pane.';
    if (path.endsWith('.tsx')) {
      mediaType = 'text/plain';
      content = appContent;
    } else if (path.endsWith('.json')) {
      mediaType = 'application/json';
      content = '{\n  "preview": true\n}\n';
    }
    return {
      name: path.split('/').at(-1) ?? path,
      mediaType,
      bytes: btoa(content),
      revision: path.endsWith('.tsx') ? appRevision : 'gallery-file-v1',
    };
  },
  async revision(_workspaceId, path) {
    return path.endsWith('.tsx') ? appRevision : 'gallery-file-v1';
  },
};

function Preview() {
  const [open, setOpen] = useState(true);
  const currentScheme = useColorScheme();
  const state = {
    ...initialState(),
    route: 'transcript' as const,
    currentSessionId: 'preview-session',
    workspaceId: 'preview-workspace',
  };
  return (
    <ConfigProvider theme={antdTheme(currentScheme)}>
      <ConversationWorkspace
        composerPlacement="transcript"
        userName="我"
        current={undefined}
        transcript={{ rows: [], lastSeq: 0, seen: new Set() }}
        files={[]}
        filesOmitted={0}
        fileActions={{
          canReveal: () => false,
          reveal: async () => undefined,
          readOriginal: async () => undefined,
          canDownloadOriginal: () => false,
        }}
        route="transcript"
        sessionId="preview-session"
        management={
          <div style={{ maxWidth: 620, margin: '36px auto', padding: '0 24px', lineHeight: 1.8 }}>
            <p>请检查工作区中的设计文件。</p>
            <p>我正在整理相关文件，稍后给出结论。</p>
          </div>
        }
        header={({ inspectorOpen, onToggleInspector }) => (
          <WorkspaceHeader
            connected
            current={{ sessionId: 'preview-session', preview: '项目讨论' }}
            navigation={{ state }}
            inspectorOpen={inspectorOpen}
            onToggleInspector={onToggleInspector}
          />
        )}
        composer={
          <div style={{ padding: 24, borderTop: '1px solid hsl(var(--border))' }}>继续对话…</div>
        }
        error={null}
        onOpenLibrary={() => undefined}
        onOpenWorkspaceFiles={() => setOpen(true)}
        view={{
          visiblePreview: null,
          visiblePending: null,
          visiblePage: null,
          dismissPagePreview: () => undefined,
          pane: null,
          setPane: () => undefined,
          openTranscriptArtifact: () => undefined,
          openFileEntry: () => undefined,
          setTranscriptPreview: () => undefined,
        }}
        workspaceFiles={
          open
            ? { browser, workspaceId: 'preview-workspace', onClose: () => setOpen(false) }
            : undefined
        }
      />
    </ConfigProvider>
  );
}

document.documentElement.dataset.scheme = scheme;
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(<Preview />);
}
