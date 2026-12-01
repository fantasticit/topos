import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { AppShell } from '@/app/shell/AppShell.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { initialState } from '@/app/composition/app-state.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { useDockHeight } from '@/features/conversation/application/activity/use-dock-height.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { installBrandFonts } from '@/shared/theme/brand-fonts.js';
import layout from '@/shared/ui/layout.module.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';
import './style.css';
import {
  DraftExtensions,
  QuotaSummary,
  FailureNotice,
  engineIconSource,
  settlePermissionMenu,
} from './draft-extensions.js';
import { models, request, transcriptFor } from './fixture-data.js';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
const screen = query.get('screen') ?? 's00-existing';
const narrow = query.get('narrow') === '1';
const isFuture = screen === 's11-handoff' || screen === 's12-input';
const running = screen === 's04-output' || screen === 's03-approval';
const failed = ['s06-missing', 's07-version', 's08-grant', 's09-login'].includes(screen);
const headerOption = screen === 's13-header-option';
document.documentElement.dataset.scheme = scheme;
document.body.style.margin = '0';
installBrandFonts();

function caption() {
  if (isFuture) {
    return 'P4 后续阶段，暂不审批';
  }
  return headerOption ? '会话头独立候选，待批；其他屏保持现状' : 'P0–P3 具体表达待批';
}
function Dock() {
  const ref = useDockHeight(true);
  const [modelId, setModelId] = useState(models[0]!.id);
  return (
    <div ref={ref} className={layout.dockBottom} data-composer-dock="bottom">
      {failed ? <FailureNotice screen={screen} /> : null}
      <AppComposer
        workspaceId="draft-workspace"
        workspaces={[{ id: 'draft-workspace', name: '项目工作区' }]}
        placement="transcript"
        sandboxMode="workspace-write"
        dispatch={() => undefined}
        models={models}
        currentModelId={modelId}
        onSelectModel={setModelId}
        onComposerSendShortcutChange={() => undefined}
        history={['请检查当前项目的构建情况。']}
        busy={running}
        onStop={() => undefined}
        {...(screen === 's03-approval' ? { pending: request } : {})}
        {...(failed ? { lock: 'send' as const } : {})}
        onUpload={async () => ({ path: 'uploads/sample.md' })}
        addonsBottom={
          screen !== 's00-existing' && !isFuture && !headerOption ? <QuotaSummary /> : null
        }
      />
    </div>
  );
}
function Fixture() {
  const [chunk, setChunk] = useState(1);
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const current: UiSession = {
    sessionId: 'draft-session',
    workspaceId: 'draft-workspace',
    preview: '检查项目构建',
    phase: running ? 'running' : 'idle',
    pendingRequests: screen === 's03-approval' ? [request] : [],
    ...(headerOption
      ? { presentation: { identity: { name: 'Codex', avatar: engineIconSource() } } }
      : {}),
  };
  const state = {
    ...initialState(),
    route: 'transcript' as const,
    currentSessionId: current.sessionId,
    workspaceId: current.workspaceId,
    sidebarCollapsed: narrow,
    sessions: [current],
  };
  useEffect(() => {
    const draft = window as Window & {
      draftReady?: boolean;
      appendDraftOutput?: () => void;
      settleDraftLayout?: () => void;
    };
    draft.appendDraftOutput = () => setChunk(2);
    draft.settleDraftLayout = settlePermissionMenu;
    draft.draftReady = true;
  }, []);
  return (
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
      <div className="draft-caption" data-design-only>
        设计 v3 · {screen} · {caption()} · 虚线标新增/改动 · 模拟数据
      </div>
      <div className="draft-runtime">
        <ShellContributionsProvider value={{}}>
          <AppShell
            scheme={scheme}
            connected
            sidebarCollapsed={narrow}
            compactViewport={narrow}
            compactSidebarOpen={false}
            onDismissSidebar={() => undefined}
            overlays={null}
            sidebar={
              <AppSidebar
                state={state}
                dispatch={() => undefined}
                workspaces={[{ id: current.workspaceId, name: '项目工作区' }]}
              />
            }
          >
            <main className={layout.main}>
              <ConversationWorkspace
                composerPlacement="transcript"
                conversationReady
                userName="用户"
                current={current}
                transcript={transcriptFor(screen, chunk)}
                files={[]}
                filesOmitted={0}
                fileActions={{
                  canReveal: () => false,
                  reveal: async () => undefined,
                  readOriginal: async () => undefined,
                  canDownloadOriginal: () => false,
                }}
                route="transcript"
                sessionId={current.sessionId}
                management={null}
                error={null}
                onAnswer={async () => true}
                header={({ inspectorOpen, onToggleInspector }) => (
                  <WorkspaceHeader
                    connected
                    current={current}
                    navigation={{ state }}
                    inspectorOpen={inspectorOpen}
                    onToggleInspector={onToggleInspector}
                    identityHost={{ catalog: [], bridge: undefined, appearance: undefined }}
                  />
                )}
                composer={<Dock />}
                onOpenWorkspaceFiles={() => undefined}
                view={{
                  visiblePreview: null,
                  visiblePending: null,
                  visiblePage: null,
                  dismissPagePreview: () => undefined,
                  pane,
                  setPane,
                  openTranscriptArtifact: () => undefined,
                  openFileEntry: () => undefined,
                  setTranscriptPreview: () => undefined,
                }}
              />
            </main>
          </AppShell>
        </ShellContributionsProvider>
      </div>
      {screen !== 's00-existing' && !isFuture ? <DraftExtensions scene={screen} /> : null}
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
