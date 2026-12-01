import 'antd/dist/reset.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { TaskSessionContext } from '@/features/conversation/ui/tasks/task-session-context.js';
import {
  TaskManagementContext,
  type Management,
} from '@/features/conversation/ui/tasks/task-management-context.js';
import { SidebarWorkspaceGroups } from '@/app/shell/SidebarWorkspaceGroups.js';
import { IdentityAvatar } from '@topos/ui/shared/ui/IdentityAvatar.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import styles from '@/shared/ui/sidebar.module.css';
import avatar from '../packages/topos-plugin-companions/assets/meyli-face.png';
import wallpaper from '../packages/topos-plugin-app-theme/assets/wallpapers/rain.webp';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/ui-material.css';

const params = new URLSearchParams(location.search);
const fixtureNow = Date.now();
const initialAge = 18 * 3600000 + 5 * 60000;
const scheme = params.get('scheme') === 'light' ? 'light' : 'dark';
Object.assign(document.documentElement.dataset, { scheme, bgImage: 'on' });
const icon = `data:image/svg+xml;base64,${btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path fill="#888" d="M0 0h18v18H0z"/></svg>',
)}`;
const inboxItems = ['attention', 'snoozed', 'archived'].map((section, index) => ({
  ref: { workspaceId: 'test-workspace', sessionId: `inbox-${index}` },
  title: '测试收件箱任务'.repeat(12),
  section,
  tagIds: [],
  activityRevision: 1,
  activityAt: fixtureNow - initialAge,
  running: false,
  error: false,
  needsResponse: false,
  snooze: null,
  sourcePresentation: { executorIcon: icon },
}));
const inboxBridge = {
  call: async (method: string) =>
    method === 'task.attention.snapshot' ? { items: inboxItems, incompleteWorkspaceIds: [] } : [],
  subscribe: () => () => {},
};
const management = {
  mode: 'inbox',
  setMode: () => {},
  setFacts: () => {},
  view: {},
  facts: [],
} as unknown as Management;
function Fixture() {
  const [current, setCurrent] = useState<string | null>(null);
  const [age, setAge] = useState(initialAge);
  const sessions = Array.from({ length: 40 }, (_, index) => ({
    sessionId: `test-${index}`,
    workspaceId: 'test-workspace',
    phase: 'idle' as const,
    pendingRequests: [],
    preview: '测试任务标题'.repeat(20),
    createdAt: fixtureNow - age,
    ...(index % 3 === 1 ? { presentation: { icon, pinned: true } } : {}),
    ...(index % 3 === 2 ? { presentation: { executorIcon: icon } } : {}),
  }));
  return (
    <>
      <select
        aria-label="测试时间跨度"
        data-r29-time-age
        value={age}
        style={{ position: 'absolute', left: 320, top: 8 }}
        onChange={(event) => setAge(Number(event.currentTarget.value))}
      >
        {[initialAge, 17 * 3600000 + 5 * 60000, 59 * 60000 + 30000, 30000, 8 * 86400000].map(
          (value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ),
        )}
      </select>
      <ConfigProvider theme={antdTheme(scheme)}>
        <div
          data-fixture-ready
          data-r29-age={age}
          style={{
            width: Number(params.get('width') ?? 260),
            height: 500,
            display: 'flex',
            flexDirection: 'column',
            backgroundImage: `url(${wallpaper})`,
          }}
        >
          <div data-avatar style={{ padding: 12 }}>
            <IdentityAvatar name="测试伙伴" src={avatar} size={24} />
          </div>
          <div className={styles.scroll} data-list-scroll>
            <SidebarWorkspaceGroups
              workspaces={[{ id: 'test-workspace', name: '测试工作区', root: '/workspace' }]}
              sessions={sessions}
              currentWorkspaceId="test-workspace"
              currentSessionId={current}
              onSelectSession={(one) => setCurrent(one.sessionId)}
              onArchiveSession={() => {}}
            />
          </div>
          <div data-r29-inbox style={{ display: 'flex', minHeight: 0, flex: 1 }}>
            <TaskRuntimeProvider
              bridge={inboxBridge as never}
              workspaceId="test-workspace"
              workspaces={[{ id: 'test-workspace', name: '测试工作区' }]}
              refresh={async () => {}}
              open={(_workspace, id) => setCurrent(id)}
              create={async () => {}}
              select={async () => {}}
              prefill={() => {}}
              configureModel={() => {}}
              modelReady
            >
              <TaskSessionContext.Provider
                value={{
                  ref: { workspaceId: 'test-workspace', sessionId: current ?? 'none' },
                  rows: [],
                  modelProfileId: null,
                  sandboxMode: 'read-only',
                  phase: 'idle',
                  sessions: [],
                  replace: () => {},
                }}
              >
                <TaskManagementContext.Provider value={management}>
                  <TaskSidebar />
                </TaskManagementContext.Provider>
              </TaskSessionContext.Provider>
            </TaskRuntimeProvider>
          </div>
        </div>
      </ConfigProvider>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
