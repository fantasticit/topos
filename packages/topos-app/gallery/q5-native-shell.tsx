import { createContext, useEffect, useState, type ReactNode } from 'react';
import { Button, Empty, Tabs, Typography } from 'antd';
import { AppShell } from '@/app/shell/AppShell.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import type { AppState } from '@/app/composition/app-state.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import {
  DEFAULT_APP_SHORTCUTS,
  DEFAULT_COMPOSER_SEND_SHORTCUT,
} from '@/features/preferences/model/index.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import { settingsNavOf } from '@/app/composition/settings-nav.js';
import type { SettingsPageRegistration } from '@/shared/lib/settings-page.js';
import styles from './q5-native-preview.module.css';

export type PreviewState = 'ready' | 'empty' | 'loading' | 'error' | 'disconnected';
export interface NativePreviewProps {
  state: PreviewState;
  onState(state: PreviewState): void;
}
const workspaces = [{ id: 'client-workspace', name: '客户端迭代' }];
export const NativeWorkbarTools = createContext<(tools: ReactNode) => void>(() => {});
const session = {
  sessionId: 'interface-review',
  workspaceId: 'client-workspace',
  phase: 'idle' as const,
  pendingRequests: [],
  title: '梳理接口变更',
  preview: '整理接口调整和验证事项',
};
export function shellState(scheme: 'light' | 'dark'): AppState {
  return {
    ...DEFAULT_APPEARANCE,
    reduceTransparency: false,
    scheme,
    schemePreference: scheme,
    systemScheme: scheme,
    currentSessionId: session.sessionId,
    overlay: 'none',
    route: 'transcript',
    skins: [],
    sessions: [session],
    workspaceId: workspaces[0]!.id,
    sandboxMode: 'workspace-write',
    sidebarCollapsed: false,
    appShortcuts: DEFAULT_APP_SHORTCUTS,
    composerSendShortcut: DEFAULT_COMPOSER_SEND_SHORTCUT,
    pendingPrompt: '',
  };
}

/** 只组合真实壳与真实输入器；没有 App 启动器、宿主发现或持久化端口。 */
export function NativeShell(props: {
  scheme: 'light' | 'dark';
  children?: ReactNode;
  overlays?: ReactNode;
  settings?: boolean;
}) {
  const [tools, setTools] = useState<ReactNode>(null);
  const [state, setState] = useState(() => shellState(props.scheme));
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const displayed = { ...state, scheme: props.scheme, sidebarCollapsed: compact };
  return (
    <NativeWorkbarTools.Provider value={setTools}>
      <AppShell
        scheme={props.scheme}
        connected
        sidebarCollapsed={compact}
        compactViewport={compact}
        compactSidebarOpen={false}
        onDismissSidebar={() => {}}
        settingsOpen={props.settings === true}
        sidebar={
          <AppSidebar
            state={displayed}
            workspaces={workspaces}
            displayName="本机用户"
            dispatch={(action) => {
              if (action.type === 'select-session') {
                setState((value) => ({ ...value, currentSessionId: action.sessionId }));
              }
            }}
          />
        }
        overlays={props.overlays}
      >
        <div className={styles.workbar ?? ''}>
          <WorkspaceHeader
            connected
            current={session}
            navigation={{ state: displayed }}
            inspectorOpen={false}
            onToggleInspector={() => {}}
          />
          <div className={styles.workbarTools ?? ''}>{tools}</div>
        </div>
        {props.children ?? <Conversation />}
      </AppShell>
    </NativeWorkbarTools.Provider>
  );
}
export function Conversation(props: { empty?: boolean; secondary?: boolean; draft?: boolean }) {
  return (
    <div className={styles.conversation ?? ''}>
      {props.secondary ? <Tabs size="small" items={[{ key: 'notes', label: '变更摘要' }]} /> : null}
      <div className={styles.messages ?? ''}>
        {props.empty ? (
          <Empty description="选择一项任务开始工作" />
        ) : (
          <>
            <Typography.Paragraph className={styles.userMessage ?? ''}>
              整理这次接口调整，列出需要验证的事项。
            </Typography.Paragraph>
            <MarkdownBody
              live={false}
              text={
                '已梳理本次变更，建议依次核对：\n\n1. 请求参数与返回结果是否兼容。\n2. 取消后是否保留未提交内容。\n3. 连接恢复后是否重新读取状态。\n\n可以在右侧工作面查看摘要，并继续补充验证记录。'
              }
            />
          </>
        )}
      </div>
      <AppComposer
        workspaceId="client-workspace"
        workspaces={workspaces}
        sandboxMode="workspace-write"
        retryPrompt={props.draft ? '还需要补充错误恢复的验证步骤。' : undefined}
        placement="transcript"
        dispatch={() => {}}
      />
    </div>
  );
}
const extraPages: SettingsPageRegistration[] = [
  {
    id: 'appearance',
    title: '外观',
    description: '主题与应用图标',
    group: 'preferences',
    component: () => null,
  },
  {
    id: 'task-island',
    title: '任务状态浮窗',
    description: '显示与提醒',
    group: 'work-mode',
    component: () => null,
  },
];
export function NativeSettings(props: {
  tab: string;
  onTab(tab: string): void;
  children: ReactNode;
}) {
  return (
    <SettingsShell
      open
      tab={props.tab}
      nav={settingsNavOf(['user', 'shortcuts', 'model', 'profile'], [], extraPages)}
      pages={[]}
      retained={null}
      renderPage={() => props.children}
      onPick={props.onTab}
      onClose={() => props.onTab('close')}
    />
  );
}
export function PreviewStatus(props: NativePreviewProps) {
  if (props.state === 'ready') {
    return null;
  }
  if (props.state === 'loading') {
    return (
      <div className={styles.state ?? ''} role="status">
        正在读取本机状态…
      </div>
    );
  }
  return (
    <div className={styles.state ?? ''}>
      <Empty
        description={
          {
            empty: '暂无本机记录',
            error: '读取未完成，已有设置保持不变',
            disconnected: '未连接到后台服务',
          }[props.state]
        }
      />
      {props.state !== 'empty' ? (
        <Button onClick={() => props.onState('ready')}>重新读取</Button>
      ) : null}
    </div>
  );
}
