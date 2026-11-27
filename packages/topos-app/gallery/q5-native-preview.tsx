import { LeaveDialog, PrivacyCover, PrivacySettings } from './q5-native-lifecycle.js';
/** Q5 初稿只用本地确定性样例，不装配宿主发现、原生调用或持久化端口。 */
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, ConfigProvider, Segmented, Select, Space } from 'antd';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { Conversation, NativeSettings, NativeShell, type PreviewState } from './q5-native-shell.js';
import {
  DockAppearance,
  NotificationSettings,
  ResourceSettings,
  TaskWindowSettings,
} from './q5-native-settings.js';
import { MenuSummary, ResourceMonitor, SplitWorkspace, TaskWindow } from './q5-native-windows.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';
import styles from './q5-native-preview.module.css';

const views = [
  { value: 'leave', label: '离开与重启' },
  { value: 'split', label: '分屏与独立窗口' },
  { value: 'resources', label: '执行资源' },
  { value: 'appearance', label: 'Dock 外观' },
  { value: 'notifications', label: '通知与应用行为' },
  { value: 'summary', label: '菜单栏摘要' },
  { value: 'task-window', label: '任务状态浮窗' },
  { value: 'monitor', label: '资源监视器' },
  { value: 'privacy', label: '应用隐私屏' },
];
const states = [
  { value: 'ready', label: '有数据' },
  { value: 'empty', label: '空态' },
  { value: 'loading', label: '加载' },
  { value: 'error', label: '失败' },
  { value: 'disconnected', label: '未连接' },
];
const params = new URLSearchParams(location.search);
function SettingsContent(props: {
  view: string;
  state: PreviewState;
  onState(state: PreviewState): void;
}) {
  if (props.view === 'appearance') {
    return <DockAppearance {...props} />;
  }
  if (props.view === 'resources') {
    return <ResourceSettings {...props} />;
  }
  if (props.view === 'task-window') {
    return <TaskWindowSettings {...props} />;
  }
  if (props.view === 'privacy') {
    return <PrivacySettings />;
  }
  return <NotificationSettings {...props} />;
}
function Preview() {
  const [keyboard, setKeyboard] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [view, setView] = useState(
    views.some((item) => item.value === params.get('view')) ? params.get('view')! : 'resources',
  );
  const [scheme, setScheme] = useState<'light' | 'dark'>(
    params.get('scheme') === 'dark' ? 'dark' : 'light',
  );
  const [state, setState] = useState<PreviewState>(
    states.some((item) => item.value === params.get('state'))
      ? (params.get('state') as PreviewState)
      : 'ready',
  );
  const [settings, setSettings] = useState(params.get('panel') === 'settings');
  const [reason, setReason] = useState(params.get('reason') === 'running' ? 'running' : 'draft');
  const [intent, setIntent] = useState(params.get('intent') === 'restart' ? 'restart' : 'leave');
  useLayoutEffect(() => {
    document.documentElement.dataset['scheme'] = scheme;
  }, [scheme]);
  const chooseView = (value: string) => {
    setView(value);
    setSettings(false);
    setState('ready');
  };
  const settingsView = ['resources', 'appearance', 'notifications'].includes(view) || settings;
  let tab = 'user';
  if (view === 'appearance') {
    tab = 'appearance';
  }
  if (view === 'task-window') {
    tab = 'task-island';
  }
  const onTab = (value: string) => {
    if (value === 'close') {
      setSettings(false);
      setView('split');
    } else if (value === 'appearance') {
      chooseView('appearance');
    } else if (value === 'task-island') {
      setView('task-window');
      setSettings(true);
    } else {
      chooseView('notifications');
    }
  };
  const control = { state, onState: setState };
  const page = <SettingsContent view={view} {...control} />;
  let overlays: ReactNode;
  if (settingsView) {
    overlays = (
      <NativeSettings tab={tab} onTab={onTab}>
        {page}
      </NativeSettings>
    );
  } else if (view === 'leave') {
    overlays = (
      <LeaveDialog {...control} running={reason === 'running'} restart={intent === 'restart'} />
    );
  }
  let workspace = <Conversation empty={state === 'empty'} draft={view === 'leave'} />;
  if (view === 'split') {
    workspace = <SplitWorkspace {...control} />;
  }
  if (view === 'monitor') {
    workspace = (
      <div className={styles.workbench}>
        <Conversation />
        <ResourceMonitor {...control} />
      </div>
    );
  }
  return (
    <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
      <div
        className={styles.preview}
        data-keyboard={keyboard}
        data-view={view}
        onKeyDownCapture={(event) => {
          if (['Tab', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
            setKeyboard(true);
          }
        }}
        onPointerDownCapture={() => setKeyboard(false)}
      >
        <aside className={styles.toolbar} aria-label="初稿预览选项">
          <div className={styles.previewHandle}>
            <span>本地样例 · 预览选项</span>
            <Button
              type="text"
              size="small"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? '收起' : '展开'}
            </Button>
          </div>
          <div className={styles.previewOptions} hidden={!expanded}>
            <Space wrap size="small">
              <Select aria-label="初稿界面" value={view} options={views} onChange={chooseView} />
              <Select aria-label="预览状态" value={state} options={states} onChange={setState} />
            </Space>
            <Space wrap size="small">
              {view === 'leave' ? (
                <>
                  <Select
                    aria-label="离开原因"
                    value={reason}
                    onChange={setReason}
                    options={[
                      { value: 'draft', label: '未发送草稿' },
                      { value: 'running', label: '后台运行中' },
                    ]}
                  />
                  <Select
                    aria-label="离开意图"
                    value={intent}
                    onChange={setIntent}
                    options={[
                      { value: 'leave', label: '离开' },
                      { value: 'restart', label: '重启' },
                    ]}
                  />
                </>
              ) : null}
              {view === 'task-window' || view === 'privacy' ? (
                <Button onClick={() => setSettings((value) => !value)}>
                  {settings ? '预览窗口' : '查看设置'}
                </Button>
              ) : null}
              <Segmented
                aria-label="预览主题"
                value={scheme}
                onChange={setScheme}
                options={[
                  { value: 'light', label: '亮色' },
                  { value: 'dark', label: '暗色' },
                ]}
              />
            </Space>
          </div>
        </aside>
        <div
          id="q5-native-canvas"
          className={styles.canvas}
          key={`${view}-${state}-${settings}-${reason}-${intent}`}
        >
          {view === 'summary' && !settingsView ? (
            <div className={styles.desktop}>
              <div className={styles.systemBar}>
                <strong>梅莉</strong>
                <span>文件</span>
                <span>编辑</span>
                <span>窗口</span>
                <span className={styles.menuAnchor}>本机任务</span>
              </div>
              <MenuSummary {...control} />
            </div>
          ) : (
            <NativeShell scheme={scheme} settings={settingsView} overlays={overlays}>
              {workspace}
            </NativeShell>
          )}
          {!settingsView && view === 'task-window' ? <TaskWindow {...control} /> : null}
          {!settingsView && view === 'privacy' ? <PrivacyCover {...control} /> : null}
        </div>
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
