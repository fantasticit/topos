import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { Profiler, useState } from 'react';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { SidebarSectionItem } from '@/app/composition/SidebarSectionItem.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';

function Fixture() {
  const [current, setCurrent] = useState('task-0');
  const query = new URLSearchParams(location.search);
  const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset['scheme'] = scheme;
  const count = query.get('many') === '1' ? 40 : 2;
  const state = {
    ...initialState(),
    workspaceId: 'workspace',
    currentSessionId: current,
    sessions: Array.from({ length: count }, (_, index) => ({
      sessionId: `task-${index}`,
      workspaceId: 'workspace',
      phase: 'idle' as const,
      pendingRequests: [],
      preview: index === 0 ? '你好' : '任务名称'.repeat(40),
      createdAt: Date.now() - index * 60000,
    })),
  };
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div style={{ width: 260, height: query.get('short') === '1' ? 450 : 800 }}>
        <ShellContributionsProvider
          value={{
            beforeTasks: (
              <Profiler
                id="sidebar-card"
                onRender={() => {
                  const root = document.getElementById('root')!;
                  root.dataset['cardCommits'] = String(
                    Number(root.dataset['cardCommits'] ?? 0) + 1,
                  );
                  root.dataset['currentSession'] = current;
                }}
              >
                <SidebarSectionItem
                  item={{
                    key: 'identity',
                    title: '示例身份',
                    summary: '简介'.repeat(40),
                    input: {},
                    updatedAt: Date.now() - 86400000,
                  }}
                  selected={false}
                  onOpen={() => setCurrent('identity')}
                />
              </Profiler>
            ),
          }}
        >
          <AppSidebar
            state={state}
            dispatch={(action) => {
              if (action.type === 'select-session') {
                setCurrent(action.sessionId);
              }
            }}
            workspaces={[{ id: 'workspace', name: '工作区'.repeat(30) }]}
            loading={query.get('loading') === '1'}
            onArchiveSession={() => undefined}
            onNewInWorkspace={() => undefined}
          />
        </ShellContributionsProvider>
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
