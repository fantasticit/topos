import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/antd-button.css';
import { useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { AppShell } from '@/app/shell/AppShell.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { TaskSessionProvider } from '@/features/conversation/ui/tasks/TaskSession.js';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import wallpaper from '../packages/topos-plugin-app-theme/assets/wallpapers/rain.webp';
const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'light' ? 'light' : 'dark';
Object.assign(document.documentElement.dataset, {
  scheme,
  bgImage: 'on',
  platform: 'macos',
  titlebar: 'overlay',
  nativeChrome: 'on',
});
const sessions = Array.from({ length: 40 }, (_, i) => ({
  sessionId: `r31-${String(i).padStart(2, '0')}`,
  workspaceId: 'fixture-space',
  phase: 'idle' as const,
  pendingRequests: [],
  // 同小时显示但不同精确时刻；活动次序刻意与创建次序不同。
  createdAt: Date.now() - 16 * 3600000 - i * 1000,
  preview: i % 2 ? '测试任务' : '请整理工作区中的材料并核对所有附件'.repeat(8),
}));
let activity = sessions.map((s, i) => s.createdAt + (i === 2 ? 200000 : 0));
const listeners = new Set<(event: never) => void>();
let hold = false;
let releases: Array<() => void> = [];
const bridge = {
  call: async (method: string) => {
    if (method === 'task.attention.snapshot') {
      if (hold) {
        await new Promise<void>((resolve) => releases.push(resolve));
      }
      return {
        items: sessions.map((s, i) => ({
          ref: { workspaceId: s.workspaceId, sessionId: s.sessionId },
          tagIds: [],
          activityAt: activity[i],
          activityRevision: 1,
          running: false,
          error: false,
          needsResponse: false,
          section: 'attention',
          snooze: null,
        })),
        incompleteWorkspaceIds: [],
      };
    }
    if (method === 'task.view-preferences.get') {
      return {
        revision: 1,
        value: {
          style: 'list',
          sortBy: 'activity',
          groupBy: 'workspace',
          fields: ['time'],
          filters: { tagIds: [] },
        },
      };
    }
    if (method === 'navigation.preferences.get') {
      return {
        revision: 1,
        value: {
          orderedContributionRefs: [],
          hiddenContributionRefs: [],
        },
      };
    }
    return {};
  },
  subscribe: (listener: (event: never) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
} as unknown as HostBridge;
const workspaces = [{ id: 'fixture-space', name: '测试工作区', root: '/workspace' }];
function Fixture() {
  const [state, dispatch] = useReducer(reduceApp, {
    ...initialState(),
    scheme,
    workspaceId: 'fixture-space',
    currentSessionId: 'r31-00',
    sessions,
  });
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div
        data-fixture-ready
        data-current-session={state.currentSessionId}
        style={{ height: '100vh', backgroundImage: `url(${wallpaper})`, backgroundSize: 'cover' }}
      >
        <TaskRuntimeProvider
          bridge={bridge}
          workspaceId="fixture-space"
          workspaces={workspaces}
          refresh={async () => {}}
          open={(_w, sessionId) => dispatch({ type: 'select-session', sessionId })}
          create={async () => {}}
          select={async () => {}}
          prefill={() => {}}
          configureModel={() => {}}
          modelReady
        >
          <TaskSessionProvider
            ref={{ workspaceId: 'fixture-space', sessionId: state.currentSessionId ?? '' }}
            rows={[]}
            sessions={sessions}
            modelProfileId={null}
            sandboxMode="read-only"
            phase="idle"
            replace={() => {}}
          >
            <ShellContributionsProvider value={{ taskContent: <TaskSidebar /> }}>
              <AppShell
                scheme={scheme}
                connected
                sidebarCollapsed={false}
                compactViewport={false}
                compactSidebarOpen={false}
                onDismissSidebar={() => {}}
                overlays={null}
                sidebar={
                  <AppSidebar
                    state={state}
                    dispatch={dispatch}
                    workspaces={workspaces}
                    onArchiveSession={() => {}}
                    onNewInWorkspace={() => {}}
                    onRevealWorkspace={() => {}}
                  />
                }
              >
                <main style={{ padding: 32 }}>
                  <button
                    data-hold
                    onClick={() => {
                      hold = true;
                    }}
                  >
                    暂停快照应答
                  </button>
                  <button
                    data-release
                    onClick={() => {
                      hold = false;
                      releases.forEach((resolve) => resolve());
                      releases = [];
                    }}
                  >
                    恢复快照应答
                  </button>
                  <button
                    data-activity
                    onClick={() => {
                      activity = activity.map((at, i) => (i === 4 ? Date.now() : at));
                      listeners.forEach((listener) => listener({ type: 'catalog' } as never));
                    }}
                  >
                    模拟新消息
                  </button>
                </main>
              </AppShell>
            </ShellContributionsProvider>
          </TaskSessionProvider>
        </TaskRuntimeProvider>
      </div>
    </ConfigProvider>
  );
}
// AppShell 的产品默认仍由 SIDEBAR_WIDTH 提供；只在窄宽验收覆盖外壳约束。
if (params.get('width') === '220') {
  const style = document.createElement('style');
  style.textContent =
    '.ant-layout-sider { flex: 0 0 220px !important; width: 220px !important; min-width: 220px !important; max-width: 220px !important; }';
  document.head.append(style);
}
createRoot(document.getElementById('root')!).render(<Fixture />);
