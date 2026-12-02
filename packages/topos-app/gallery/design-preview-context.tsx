import { ConfigProvider, Input, Button, Space } from 'antd';
import { useState, type ReactNode } from 'react';
import { useCompactViewport } from '@/shared/lib/use-compact-viewport.js';
import { AppShell } from '@/app/shell/AppShell.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { Code, FolderOpen, Monitor, CircleHelp as CircleHalf } from '@topos/ui/icons.js';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { initialState } from '@/app/composition/app-state.js';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import { SurfaceRetentionProvider } from '@/app/routing/surface-retention.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { sessionOf } from './fixtures.js';
import { conversationPreview } from './conversation-preview.js';
import type { PreviewScene } from './design-preview-types.js';

const session = sessionOf({
  sessionId: '核对项目配置与说明',
  workspaceId: '产品研发',
  title: '核对项目配置与说明',
});
export function PreviewContext({
  scene,
  scheme,
  children,
  actions,
}: {
  scene: PreviewScene;
  scheme: 'light' | 'dark';
  children: ReactNode;
  actions?: ReactNode;
}) {
  const state = {
    ...initialState(),
    route: scene.placement === 'page' ? 'preview' : 'transcript',
    currentSessionId: session.sessionId,
    workspaceId: '产品研发',
    sessions: [session],
    scheme,
  };
  const noop = () => undefined;
  const compact = useCompactViewport();

  return (
    <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
      <SurfaceRetentionProvider>
        <AppShell
          scheme={scheme}
          connected
          settingsOpen={scene.placement === 'settings'}
          sidebarCollapsed={compact}
          compactViewport={compact}
          compactSidebarOpen={false}
          onDismissSidebar={noop}
          sidebar={
            <AppSidebar
              state={state}
              dispatch={noop}
              workspaces={[{ id: '产品研发', name: '产品研发' }]}
              additionalNav={
                scene.placement === 'page'
                  ? [
                      {
                        id: 'preview',
                        title: scene.title,
                        icon: <PluginSurfaceIcon name={scene.icon ?? 'puzzle'} />,
                        primary: true,
                      },
                    ]
                  : []
              }
            />
          }
          overlays={
            scene.placement === 'settings' ? (
              <SettingsShell
                open
                tab="preview"
                nav={[
                  {
                    id: 'preferences',
                    title: '偏好',
                    items: [
                      { key: 'user', title: '通用', description: '' },
                      {
                        key: 'appearance',
                        title: '外观',
                        description: '',
                        icon: <CircleHalf size={15} />,
                      },
                      {
                        key: 'preview',
                        title: scene.title,
                        description: scene.description,
                        icon: <PreviewIcon name={scene.icon} />,
                      },
                    ],
                  },
                ]}
                actions={actions}
                pages={[]}
                retained={null}
                renderPage={() => children}
                onPick={noop}
                onClose={noop}
              />
            ) : null
          }
        >
          {scene.placement === 'page' ? children : null}
          {scene.placement === 'task' ? <PreviewTask scene={scene}>{children}</PreviewTask> : null}
        </AppShell>
      </SurfaceRetentionProvider>
    </ConfigProvider>
  );
}

function PreviewTask({ scene, children }: { scene: PreviewScene; children: ReactNode }) {
  const noop = () => undefined;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const view = {
    pane,
    setPane,
    visiblePreview: null,
    visiblePending: null,
    visiblePage: null,
    dismissPagePreview: noop,
    openTranscriptArtifact: noop,
    openFileEntry: noop,
    setTranscriptPreview: noop,
  };
  return (
    <div className="design-preview-task">
      <ConversationWorkspace
        workspace={{ id: '产品研发', name: '产品研发' }}
        view={view}
        composerPlacement="transcript"
        userName=""
        current={session}
        transcript={conversationPreview()}
        files={[]}
        filesOmitted={0}
        fileActions={{
          canReveal: () => false,
          reveal: async () => undefined,
          readOriginal: async () => undefined,
          canDownloadOriginal: () => false,
        }}
        route="transcript"
        sessionId={session.sessionId}
        management={null}
        error={null}
        onOpenWorkspaceFiles={noop}
        header={() => (
          <AppWorkbar
            route="transcript"
            connected
            threadId={session.sessionId}
            threadTitle={session.title ?? '示例任务'}
          />
        )}
        composer={
          <div className="design-preview-composer">
            <Input.TextArea aria-label="任务消息" placeholder="继续描述需要处理的内容" rows={2} />
            <Space>
              <Button disabled>仅预览</Button>
            </Space>
          </div>
        }
      />
      <aside
        className="design-preview-side"
        style={{ width: scene.paneWidth ?? 460 }}
        aria-label={scene.title}
      >
        {children}
      </aside>
    </div>
  );
}

function PreviewIcon({ name }: { name?: string | undefined }) {
  const icons = { folder: FolderOpen, code: Code, monitor: Monitor };
  const Icon = icons[name as keyof typeof icons];
  return Icon === undefined ? (
    <PluginSurfaceIcon name={name ?? 'puzzle'} size={15} />
  ) : (
    <Icon size={15} />
  );
}
