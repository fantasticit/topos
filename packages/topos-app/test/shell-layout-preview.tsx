import { ChatCircleDots, Files, NotePencil, Plug } from '@phosphor-icons/react';
import { Button, ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { AppShell, ShellTitlebarTools } from '@/app/shell/AppShell.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { NativeWindowControls } from '@/app/shell/WindowControls.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';
// 预览栏外框随通用文件预览迁到 @topos/ui（硬切 C3c）。
import filePreview from '@topos/ui/shared/file-preview/ui/file-preview-pane.module.css';
import { applyWindowChromeFromEnv } from '@/platform/desktop/window-chrome.js';
import { BrandLockup } from '@/shared/ui/BrandLockup.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import layout from '@/shared/ui/layout.module.css';
import sidebar from '@/shared/ui/sidebar.module.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const params = new URLSearchParams(location.search);
const connected = params.get('connected') !== 'false';
const platform = params.get('platform') ?? 'macos';
const scheme = params.get('theme') === 'dark' ? 'dark' : 'light';
const contentMode = params.get('content') === 'pane' ? 'pane' : 'conversation';
const modalOpen = params.get('modal') === 'open';
const inspectorOpen = params.get('inspector') !== 'closed';
const compactViewport = window.innerWidth <= 760;
const sidebarCollapsed = compactViewport || params.get('sidebar') === 'collapsed';
const userAgent = platform === 'windows' ? 'Windows NT 10.0' : 'Macintosh; Mac OS X';
Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: userAgent });
Object.assign(window, { __TAURI_INTERNALS__: {} });
applyWindowChromeFromEnv(window);
/*
 * 主题 token 挂在 `:root[data-scheme]` 上，真实应用由 `applyAppearance` 写到根元素；
 * 只把 `scheme` 交给 `AppShell` 时根上没有这一格，暗色档的 token 一个都不生效。
 */
document.documentElement.dataset.scheme = scheme;
// `translucency=native`：壳报告原生材质可用时写到根上的那一格（`native-material.ts`）。
if (params.get('translucency') === 'native') {
  document.documentElement.dataset.translucency = 'native';
}
// `reduced`：用户在外观设置里打开「降低侧栏透明度」时写到根上的那一格。
if (params.get('reduced') === 'true') {
  document.documentElement.dataset.reducedTransparency = '';
}

function recordShellAction(action: string): void {
  document.documentElement.dataset.shellAction = action;
}

function Sidebar() {
  return (
    <nav className={sidebar.sider} data-sidebar="true" data-collapsed="false">
      <div className={sidebar.brandHeader}>
        <BrandLockup />
      </div>
      <div className={sidebar.nav}>
        <Button type="text" block icon={<NotePencil size={16} />}>
          新建任务
        </Button>
        <Button type="text" block icon={<Files size={16} />}>
          文件页
        </Button>
        <Button type="text" block icon={<Plug size={16} />}>
          插件
        </Button>
      </div>
      <section style={{ padding: '12px 8px' }}>
        <strong>任务</strong>
        <p>桌面框架设计</p>
        <p style={{ opacity: 0.56 }}>跨平台标题栏</p>
      </section>
    </nav>
  );
}

function Preview() {
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <NativeWindowControls />
      <AppShell
        scheme={scheme}
        connected={connected}
        sidebarCollapsed={sidebarCollapsed}
        compactViewport={compactViewport}
        compactSidebarOpen={false}
        onDismissSidebar={() => undefined}
        titlebarTools={
          <ShellTitlebarTools
            collapsed={sidebarCollapsed}
            shortcuts={DEFAULT_APP_SHORTCUTS}
            onSearch={() => recordShellAction('search')}
            actions={{
              toggleSidebar: () => recordShellAction('toggle-sidebar'),
              onNew: () => recordShellAction('new-task'),
              onOpenSettings: () => recordShellAction('settings'),
            }}
          />
        }
        sidebar={sidebarCollapsed ? null : <Sidebar />}
        overlays={
          modalOpen ? (
            <AppModal open centered footer={null} width={720} onCancel={() => undefined}>
              <section data-preview-layer-modal="true" style={{ minHeight: 360, padding: 24 }}>
                <h2>设置</h2>
                <p>应用级模态层必须完整覆盖文件预览。</p>
              </section>
            </AppModal>
          ) : null
        }
      >
        <main className={layout.main} data-main={contentMode}>
          <span
            data-main-corner-probe="true"
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              zIndex: 10,
              width: 18,
              height: 18,
              opacity: 0,
            }}
          />
          {contentMode === 'pane' ? <AppWorkbar route="workspaces" connected /> : null}
          <div
            className={layout.workArea}
            data-inspector-open={String(contentMode === 'conversation' && inspectorOpen)}
            /* 与 `useInspectorOverlayFocus` 同一个判据：覆盖层几何只读这个属性。 */
            data-inspector-overlay={String(
              contentMode === 'conversation' && compactViewport && inspectorOpen,
            )}
            data-work-area="true"
          >
            <section className={layout.conversationColumn}>
              {contentMode === 'pane' ? (
                <div data-pane-body data-scroll-pane className={layout.body}>
                  <div
                    data-pane-first-control
                    style={{ height: 42, border: '1px solid currentColor', opacity: 0.35 }}
                  />
                  <div style={{ height: 1400 }} aria-hidden="true" />
                </div>
              ) : (
                <>
                  <AppWorkbar
                    route="transcript"
                    connected={connected}
                    threadId="preview"
                    threadTitle="桌面框架设计"
                    inspectorOpen={inspectorOpen}
                    onToggleInspector={() => {
                      document.documentElement.dataset.workbarAction = 'inspector';
                    }}
                    overlayActions={[
                      {
                        id: 'fixture-observer',
                        title: '运行记录',
                        icon: 'pulse',
                        open: false,
                        onToggle: () => {
                          document.documentElement.dataset.workbarAction = 'overlay';
                        },
                      },
                    ]}
                  />
                  <div style={{ maxWidth: 720, margin: '56px auto', padding: '0 42px' }}>
                    <div style={{ opacity: 0.55, marginBottom: 22 }}>今天</div>
                    <h2>统一窗口框架</h2>
                    <p>折叠与搜索固定在顶部，任务内容保持宽阔、安静的阅读区域。</p>
                    <p style={{ marginTop: 32 }}>生成的文件会在最右侧独立预览，不覆盖对话内容。</p>
                    <Button type="primary" data-primary-focus-sample="true">
                      主要操作
                    </Button>
                  </div>
                </>
              )}
            </section>
            {contentMode === 'conversation' && inspectorOpen ? (
              <aside className={layout.previewColumn} data-preview-column="true">
                <div className={modalOpen ? filePreview.previewPane : undefined}>
                  <header className={layout.inspectorHeader} data-inspector-header="true">
                    <ChatCircleDots size={17} />
                    <strong>文件预览</strong>
                  </header>
                  <div style={{ padding: 20 }}>
                    <strong>desktop-shell-design.md</strong>
                    <p style={{ opacity: 0.6 }}>预览固定在窗口最右侧</p>
                  </div>
                  {modalOpen ? (
                    <div
                      data-preview-sdk-layer="true"
                      style={{
                        position: 'fixed',
                        inset: '60px 0 0 auto',
                        width: '42%',
                        zIndex: 9999,
                        background:
                          'linear-gradient(180deg, #111827 0 40%, #8b2431 40% 76%, #111827 76%)',
                      }}
                    />
                  ) : null}
                </div>
              </aside>
            ) : null}
          </div>
        </main>
      </AppShell>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Preview />);
