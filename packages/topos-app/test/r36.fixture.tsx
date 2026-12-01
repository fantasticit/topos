import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
let dismissedVersion: string | undefined;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (_: string, args: { action: string }) => {
      if (args.action === 'dismiss') {
        dismissedVersion = '0.1.150';
      }
      if (args.action === 'install') {
        document.body.dataset['install'] = 'requested';
      }
      return {
        phase: 'ready',
        route: 'signed',
        automatic: true,
        automaticSupported: false,
        dismissedVersion,
        candidate: { version: '0.1.150', notes: '## 安装包\n\n- 已验证' },
      };
    },
  },
});
const state = {
  ...initialState(),
  sidebarCollapsed: false,
  workspaceId: 'r36',
  sessions: Array.from({ length: 40 }, (_, i) => ({
    sessionId: `r36-${i}`,
    workspaceId: 'r36',
    phase: 'idle' as const,
    pendingRequests: [],
    preview: '任务名称'.repeat(10),
  })),
};
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <div style={{ width: query.get('narrow') ? 224 : 260, height: 700 }}>
      <ShellContributionsProvider value={{}}>
        <AppSidebar
          state={state}
          dispatch={() => undefined}
          workspaces={[{ id: 'r36', name: '工作区' }]}
        />
      </ShellContributionsProvider>
    </div>
  </ConfigProvider>,
);
