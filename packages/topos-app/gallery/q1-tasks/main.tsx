import { useCompactViewport } from '@/shared/lib/use-compact-viewport.js';
import { ConfigProvider, Button, Select, Space, Popover } from 'antd';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell } from '@/app/shell/AppShell.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { initialState, type AppAction } from '@/app/composition/app-state.js';
import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { Conversation } from './conversation.js';
import { ConversationDialog } from './dialogs.js';
import { InboxSidebar, Organization } from './organization.js';
import { PreviewSettings } from './settings.js';
import { HistorySearch } from './search.js';
import { ContributionPreview } from './contribution.js';
import {
  SCENES,
  STATES,
  SESSIONS,
  WORKSPACES,
  type PreviewState,
  type PreviewFork,
} from './fixtures.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';
import './preview.css';
const query = new URLSearchParams(location.search);
function Preview() {
  const [scene, setScene] = useState(
    query.get('scene') ?? (query.has('entry') ? 'contribution' : 'history'),
  );
  const [state, setState] = useState<PreviewState>(
    (STATES.some((item) => item.value === query.get('state'))
      ? query.get('state')
      : 'main') as PreviewState,
  );
  const [scheme, setScheme] = useState<'light' | 'dark'>(
    query.get('scheme') === 'dark' ? 'dark' : 'light',
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [fork, setFork] = useState<PreviewFork>({
    index: 2,
    role: query.get('role') === 'assistant' ? 'assistant' : 'user',
  });
  const [rewindIndex, setRewindIndex] = useState(2);
  const [organizationTab, setOrganizationTab] = useState(query.get('tab') ?? 'tags');
  const openFork = (value: PreviewFork) => {
    setFork(value);
    setScene('fork');
  };
  const settings = scene === 'assistance' || scene === 'language';
  const compact = useCompactViewport();
  const current =
    scene === 'branch-result'
      ? {
          ...SESSIONS[0]!,
          sessionId: 'preview-new-branch',
          title: '上线检查项 · 验证分支',
          preview: '上线检查项 · 验证分支',
        }
      : SESSIONS[0]!;
  const shellState = {
    ...initialState(),
    route: 'transcript' as const,
    workspaceId: 'preview-project',
    currentSessionId: current.sessionId,
    sessions:
      scene === 'branch-result'
        ? [{ ...current, createdAt: Date.UTC(2026, 10, 27, 8, 1) }, ...SESSIONS]
        : SESSIONS,
    scheme,
    sidebarCollapsed: false,
  };
  useEffect(
    () =>
      applyAppearance(
        document.documentElement,
        { ...DEFAULT_APPEARANCE, reduceTransparency: true, motion: 'reduce' },
        scheme,
      ),
    [scheme],
  );
  const dispatch = (action: AppAction) => {
    if (action.type === 'open-settings') {
      setScene('language');
    }
    if (action.type === 'open-palette') {
      setScene('search');
    }
    if (action.type === 'select-session') {
      setScene('history');
    }
  };
  const controls = (
    <Space orientation="vertical" className="q1-preview-controls" aria-label="初稿预览控制">
      <span>确定性本地样例，不连接真实数据</span>
      <Select
        aria-label="预览界面"
        value={scene}
        onChange={setScene}
        options={[
          ...SCENES.map(([value, label]) => ({ value, label })),
          ...(scene === 'contribution' ? [{ value: 'contribution', label: '贡献预览' }] : []),
        ]}
      />
      <Select aria-label="预览状态" value={state} onChange={setState} options={STATES} />
      <Button onClick={() => setScheme(scheme === 'dark' ? 'light' : 'dark')}>
        {scheme === 'dark' ? '亮色' : '暗色'}
      </Button>
    </Space>
  );
  return (
    <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
      <div className={`q1-preview ${scene === 'inbox' ? 'q1-inbox' : ''}`}>
        <ShellContributionsProvider
          value={{
            beforeTasks:
              scene === 'inbox' ? (
                <InboxSidebar state={state} onSelect={() => setScene('history')} />
              ) : undefined,
          }}
        >
          <AppShell
            scheme={scheme}
            connected
            settingsOpen={settings}
            sidebarCollapsed={false}
            compactViewport={compact}
            compactSidebarOpen={sidebarOpen}
            onDismissSidebar={() => setSidebarOpen(false)}
            sidebar={
              <AppSidebar
                state={shellState}
                dispatch={dispatch}
                workspaces={WORKSPACES}
                displayName="本地演示"
              />
            }
            overlays={
              <>
                <ConversationDialog
                  key={`${scene}-${state}`}
                  scene={scene}
                  state={state}
                  onClose={() => setScene('history')}
                  fork={fork}
                  rewindIndex={rewindIndex}
                  onForkCreated={(value) => {
                    setFork(value);
                    setScene('branch-result');
                  }}
                />
                {scene === 'search' ? (
                  <HistorySearch state={state} onClose={() => setScene('history')} />
                ) : null}
              </>
            }
          >
            <WorkspaceHeader
              connected
              current={current}
              navigation={{ state: shellState }}
              overlayActions={[
                ...(compact
                  ? [
                      {
                        id: 'navigation',
                        title: '任务列表',
                        icon: 'sidebar',
                        open: sidebarOpen,
                        onToggle: () => setSidebarOpen(!sidebarOpen),
                      },
                    ]
                  : []),
                {
                  id: 'view',
                  title: '视图',
                  icon: 'sliders',
                  open: scene === 'organization' && organizationTab === 'view',
                  onToggle: () => {
                    setOrganizationTab('view');
                    setScene('organization');
                  },
                },
                {
                  id: 'tags',
                  title: '管理标签',
                  icon: 'tag',
                  open: scene === 'organization' && organizationTab === 'tags',
                  onToggle: () => {
                    setOrganizationTab('tags');
                    setScene('organization');
                  },
                },
              ]}
              inspectorOpen={false}
              onToggleInspector={() => setScene('controls')}
            />
            <main className="q1-main">
              <Conversation
                key={`${scene}-${state}`}
                scene={scene}
                state={['history', 'navigation', 'branch-result'].includes(scene) ? state : 'main'}
                onScene={setScene}
                onFork={openFork}
                onRewind={(index) => {
                  setRewindIndex(index);
                  setScene('rewind');
                }}
                {...(scene === 'branch-result' ? { forkResult: fork } : {})}
                contribution={
                  scene === 'contribution' ? <ContributionPreview state={state} /> : undefined
                }
              />
              {scene === 'organization' ? (
                <Organization
                  key={organizationTab}
                  initialTab={organizationTab}
                  state={state}
                  onClose={() => setScene('history')}
                />
              ) : null}
            </main>
          </AppShell>
        </ShellContributionsProvider>
        {settings ? (
          <PreviewSettings
            scene={scene}
            state={state}
            onClose={() => setScene('history')}
            onScene={setScene}
          />
        ) : null}
        <div className="q1-preview-launcher">
          <Popover
            trigger="click"
            placement="topRight"
            content={controls}
            title="预览控制"
            zIndex={1200}
          >
            <Button size="small" aria-label="本地样例" title="本地样例">
              <span className="q1-preview-label">本地样例</span>
              <span className="q1-preview-icon" aria-hidden>
                ···
              </span>
            </Button>
          </Popover>
        </div>
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
