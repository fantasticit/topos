import { useEffect, useReducer, useState, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, ConfigProvider, Layout, Spin } from 'antd';
import { AppShell, ShellTitlebarTools } from '@/app/shell/AppShell.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { applyWindowChromeFromEnv } from '@/platform/desktop/window-chrome.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { sessionOf } from './fixtures.js';
import styles from './surface-preview.module.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import 'antd/dist/reset.css';

interface PreviewSlots {
  sidebar: ReactNode;
  content: ReactNode;
  tools?: ReactNode;
}
interface PreviewProps {
  query: URLSearchParams;
  render(slots: PreviewSlots): ReactNode;
}
interface PreviewModule {
  Preview: ComponentType<PreviewProps>;
}
// 只加载各所有者自己的预览入口；平台不持有界面文案、身份或样例内容。
const entries = import.meta.glob('../../*/gallery/preview.tsx');
const query = new URLSearchParams(location.search);
const scheme: 'dark' | 'light' = query.get('scheme') === 'dark' ? 'dark' : 'light';
applyAppearance(document.documentElement, DEFAULT_APPEARANCE, scheme);
applyWindowChromeFromEnv(window);

function Frame(props: { preview: ComponentType<PreviewProps> }) {
  const [compact, setCompact] = useState(window.innerWidth <= 760);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [state, dispatch] = useReducer(reduceApp, undefined, () => ({
    ...initialState(),
    scheme,
    workspaceId: 'gallery-workspace',
    currentSessionId: 'gallery-task',
    route: 'transcript' as const,
    sidebarCollapsed: false,
    sessions: [
      sessionOf({
        sessionId: 'gallery-task',
        workspaceId: 'gallery-workspace',
        title: '整理本周交付记录',
        preview: '整理本周交付记录',
      }),
    ],
  }));
  useEffect(() => {
    const resize = () => setCompact(window.innerWidth <= 760);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const toggle = () =>
    compact
      ? setSidebarOpen((value) => !value)
      : dispatch({ type: 'sidebar', collapsed: !state.sidebarCollapsed });
  const Preview = props.preview;
  return (
    <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
      <Preview
        query={query}
        render={(slots) => (
          <ShellContributionsProvider
            value={{
              beforeTasks: slots.sidebar,
            }}
          >
            <>
              <AppShell
                scheme={scheme}
                connected
                sidebarCollapsed={compact ? false : state.sidebarCollapsed}
                compactViewport={compact}
                compactSidebarOpen={sidebarOpen}
                onDismissSidebar={() => setSidebarOpen(false)}
                titlebarTools={
                  <ShellTitlebarTools
                    collapsed={state.sidebarCollapsed}
                    shortcuts={state.appShortcuts}
                    onSearch={() => undefined}
                    actions={{
                      toggleSidebar: toggle,
                      onNew: () => undefined,
                      onOpenSettings: () => undefined,
                    }}
                  />
                }
                sidebar={
                  <AppSidebar
                    state={state}
                    dispatch={dispatch}
                    displayName="林晓"
                    workspaces={[{ id: 'gallery-workspace', name: '产品协作' }]}
                  />
                }
                overlays={null}
              >
                <Layout.Content className={styles.content}>{slots.content}</Layout.Content>
              </AppShell>
              <aside className={styles.tools} aria-label="设计审阅">
                {slots.tools}
              </aside>
            </>
          </ShellContributionsProvider>
        )}
      />
    </ConfigProvider>
  );
}
function Loader() {
  const [module, setModule] = useState<PreviewModule>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const owner = query.get('owner') ?? '';
    const load = entries[`../../${owner}/gallery/preview.tsx`];
    if (load === undefined) {
      setFailed(true);
      return;
    }
    let active = true;
    void load().then(
      (value) => {
        if (active) {
          setModule(value as PreviewModule);
        }
      },
      () => {
        if (active) {
          setFailed(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, []);
  if (failed) {
    return (
      <Alert
        title="预览入口无法读取"
        description="请核对所有者名称及其 gallery 入口。"
        type="error"
      />
    );
  }
  return module === undefined ? <Spin fullscreen /> : <Frame preview={module.Preview} />;
}
createRoot(document.getElementById('root')!).render(<Loader />);
