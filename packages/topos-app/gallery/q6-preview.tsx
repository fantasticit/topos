/** 中性画廊承载器：页面模块可来自当前仓库的任一 owner；不注册产品贡献。 */
import zhCN from 'antd/locale/zh_CN.js';
import { useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntdApp, ConfigProvider, Select, Space, Alert, theme } from 'antd';
import {
  SlidersHorizontal,
  Palette,
  Sparkles as Sparkle,
  Blocks as SquaresFour,
  Star,
  Database,
  Download as DownloadSimple,
  ChartLine,
  CircleHelp as Question,
  Info,
} from '@topos/ui/icons.js';
import {
  loadPreviewScenes,
  selectedPreview,
  previewUrl,
  type PreviewScene,
} from './q6-preview-scenes.js';
import { AppShell } from '@/app/shell/AppShell.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { initialState } from '@/app/composition/app-state.js';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { applyAppearance } from '@/shared/theme/appearance.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import type { SettingsNavSection } from '@/app/composition/settings-nav.js';
import { type PreviewState } from './q6-preview-kit.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/ui-material.css';
import 'antd/dist/reset.css';
import './q6-preview.css';

const query = new URLSearchParams(location.search);
document.documentElement.dataset.previewInput = 'pointer';
function navigation(title: string, description: string): SettingsNavSection[] {
  const labels = [
    ['user', '通用', SlidersHorizontal],
    ['appearance', '外观', Palette],
    ['personalization', '个性化', Sparkle],
    ['model', '模型来源', SquaresFour],
    ['favorites', '模型收藏', Star],
    ['storage', '存储空间', Database],
    ['task-import', '任务导入', DownloadSimple],
    ['usage-history', '用量历史', ChartLine],
    ['help', '帮助', Question],
    ['about', '关于', Info],
  ] as const;
  return [
    {
      id: 'preferences',
      title: '',
      items: labels.map(([key, name, Icon]) => ({
        key,
        title: name,
        icon: <Icon size={15} />,
        description: name === title ? description : '',
      })),
    },
  ];
}
function Gallery({ scene, scenes }: { scene: PreviewScene; scenes: PreviewScene[] }) {
  const draft = scene.definition;
  const initialTab =
    navigation(draft.title, draft.description)[0]?.items.find((item) => item.title === draft.title)
      ?.key ?? 'user';
  const [scheme, setScheme] = useState<'light' | 'dark'>(
    query.get('scheme') === 'dark' ? 'dark' : 'light',
  );
  const [state, setState] = useState<PreviewState>((query.get('state') as PreviewState) ?? 'main');
  const [settings, setSettings] = useState(draft.placement === 'settings');
  const [tab, setTab] = useState(initialTab);
  const [feedback, setFeedback] = useState('本地样例，不调用真实能力');
  useEffect(() => {
    applyAppearance(document.documentElement, DEFAULT_APPEARANCE, scheme);
  }, [scheme]);
  useEffect(() => {
    const handle = (event: Event) =>
      setFeedback(`预览操作：${String((event as CustomEvent<unknown>).detail)}；未写入真实数据`);
    window.addEventListener('gallery-preview-action', handle);
    return () => window.removeEventListener('gallery-preview-action', handle);
  }, []);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        [
          'Tab',
          'Enter',
          ' ',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'Home',
          'End',
          'Escape',
        ].includes(event.key)
      ) {
        document.documentElement.dataset.previewInput = 'keyboard';
      }
    };
    const pointer = () => {
      document.documentElement.dataset.previewInput = 'pointer';
    };
    document.addEventListener('keydown', keyboard, true);
    document.addEventListener('pointerdown', pointer, true);
    return () => {
      document.removeEventListener('keydown', keyboard, true);
      document.removeEventListener('pointerdown', pointer, true);
      delete document.documentElement.dataset.previewInput;
    };
  }, []);
  const content = <draft.Component key={state} state={state} />;
  const shellState = {
    ...initialState(),
    scheme,
    route: draft.navigationTitle || draft.sidebar ? 'preview-surface' : 'plugins',
    workspaceId: 'w1',
  };
  const overlays: ReactNode = (
    <SettingsShell
      open={settings}
      tab={tab}
      nav={navigation(draft.title, draft.description)}
      pages={[]}
      retained={null}
      onPick={setTab}
      onClose={() => setSettings(false)}
      renderPage={() =>
        tab === initialTab ? (
          <div className="q6-stack">{content}</div>
        ) : (
          <Alert type="info" title="请返回当前初稿栏目，或从索引打开该界面。" />
        )
      }
    />
  );
  return (
    <ConfigProvider locale={zhCN} theme={galleryTheme(scheme)} button={{ autoInsertSpace: false }}>
      <AntdApp className="q6-app">
        <ShellContributionsProvider value={{ beforeTasks: draft.sidebar }}>
          <AppShell
            scheme={scheme}
            connected
            settingsOpen={settings}
            sidebarCollapsed={false}
            compactViewport={false}
            compactSidebarOpen={false}
            onDismissSidebar={() => undefined}
            sidebar={
              <AppSidebar
                displayName="林溪"
                additionalNav={
                  draft.navigationTitle
                    ? [
                        {
                          id: 'preview-surface',
                          title: draft.navigationTitle,
                          icon: null,
                          primary: true,
                        },
                      ]
                    : []
                }
                state={shellState}
                dispatch={(action) => {
                  if (action.type === 'open-settings') {
                    setTab(initialTab);
                    setSettings(true);
                  }
                }}
                workspaces={[{ id: 'w1', name: '产品研发' }]}
              />
            }
            overlays={overlays}
          >
            <main className="q6-content">{settings ? null : content}</main>
          </AppShell>
        </ShellContributionsProvider>
        <aside className="q6-review" aria-label="初稿审阅工具">
          <span>{feedback}</span>
          <Space wrap>
            <Select
              aria-label="预览场景"
              size="small"
              value={scene.id}
              style={{ width: 210 }}
              options={scenes.map((item) => ({ value: item.id, label: item.label }))}
              onChange={(id) => {
                const next = scenes.find((item) => item.id === id);
                if (next) {
                  location.assign(previewUrl(next, scheme, state));
                }
              }}
            />
            <Select
              aria-label="预览主题"
              size="small"
              value={scheme}
              onChange={setScheme}
              options={[
                { value: 'light', label: '亮色' },
                { value: 'dark', label: '暗色' },
              ]}
            />
            <Select
              aria-label="预览状态"
              size="small"
              value={state}
              onChange={setState}
              options={[
                { value: 'main', label: '有数据' },
                { value: 'empty', label: '空态' },
                { value: 'loading', label: '加载' },
                { value: 'error', label: '失败' },
                { value: 'disconnected', label: '未连接' },
              ]}
            />
          </Space>
        </aside>
      </AntdApp>
    </ConfigProvider>
  );
}
function galleryTheme(scheme: 'light' | 'dark') {
  const config = antdTheme(scheme);
  const colors = theme.getDesignToken(config);
  return {
    ...config,
    components: {
      ...config.components,
      Switch: {
        ...config.components?.Switch,
        colorPrimary: colors.colorInfo,
        colorPrimaryHover: colors.colorInfoHover,
        handleBg: colors.colorWhite,
        colorTextLightSolid: colors.colorWhite,
      },
    },
  };
}
void loadPreviewScenes()
  .then((scenes) =>
    createRoot(document.getElementById('root')!).render(
      <Gallery scene={selectedPreview(scenes, query)} scenes={scenes} />,
    ),
  )
  .catch((error: unknown) =>
    createRoot(document.getElementById('root')!).render(
      <Alert type="error" title={error instanceof Error ? error.message : '初稿未能加载'} />,
    ),
  );
