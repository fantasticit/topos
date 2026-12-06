import { ExecutionResourceSettings } from '@/features/native-desktop/index.js';
import type { PreferenceCall } from '@/features/preferences/application/index.js';
import {
  AppShortcutSettings,
  BuiltinToolsCenter,
  DesktopBehaviorSettings,
  GeneralCenter,
  LocaleSettings,
  PersonalizationCenter,
  UserCenter,
} from '@/features/preferences/index.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';
import { SecurityCenter } from '@/features/security/index.js';
import { KEEP_AWAKE_TITLE } from '@topos/ui/shared/lib/keep-awake-copy.js';
import { ActionButton, SelectionDialog, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import type { AppSettingsProps } from './app-settings-props.js';
import { defineSettingsPages, type SettingsPageContext } from './settings-registry.js';

type Ports = AppSettingsProps;
const Context = createContext<Ports | null>(null);
export function PreferencePageProvider(props: { ports: Ports; children: ReactNode }) {
  return <Context.Provider value={props.ports}>{props.children}</Context.Provider>;
}
function usePorts() {
  const ports = useContext(Context);
  const bridge = ports?.pluginPlatform?.bridge;
  const call: PreferenceCall = useCallback(
    (method, params) =>
      bridge === undefined
        ? Promise.reject(new Error('后台服务未连接。'))
        : bridge.call(method, params),
    [bridge],
  );
  return { ports, call };
}
function GeneralPage(context: SettingsPageContext) {
  const { ports, call } = usePorts();
  return (
    <div data-settings-general-stack>
      <SettingsGroup title="本机使用">
        <SettingsRow
          title={ports?.displayName?.trim() || '本机用户'}
          description="工作记录保存在当前电脑。"
        >
          <ActionButton onClick={() => context.navigate('storage', 'directories')}>
            查看数据目录
          </ActionButton>
        </SettingsRow>
      </SettingsGroup>
      <LocaleSettings call={call} visible={context.visible} />
      <GeneralCenter
        keepAwake={ports?.keepAwake ?? false}
        clientNotifications={ports?.clientNotifications ?? true}
        onSaveName={ports?.onSaveName ?? (() => undefined)}
        onSaveKeepAwake={ports?.onSaveKeepAwake}
        onSaveClientNotifications={ports?.onSaveClientNotifications}
      />
      <DesktopBehaviorSettings call={call} visible={context.visible} navigate={context.navigate} />
      <ExecutionResourceSettings call={call} visible={context.visible} onDirty={context.setDirty} />
    </div>
  );
}
function PersonalizationPage(context: SettingsPageContext) {
  const { ports, call } = usePorts();
  const [manage, setManage] = useState(false);
  const [query, setQuery] = useState('');
  const entries = (ports?.pluginConfigs ?? []).filter((entry) =>
    entry.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <PersonalizationCenter
        call={call}
        visible={context.visible}
        setDirty={context.setDirty}
        onManage={() => setManage(true)}
        onWorkspace={() => context.navigate('workspaces')}
        identity={(onDirty) =>
          ports?.onSaveName === undefined ? null : (
            <UserCenter
              displayName={ports.displayName}
              onSaveName={ports.onSaveName}
              onDirty={onDirty}
            />
          )
        }
      />
      <SelectionDialog
        open={manage}
        title="管理已有偏好"
        query={query}
        onQuery={setQuery}
        onClose={() => setManage(false)}
      >
        <p>选择提供偏好的能力。修改与移除由该能力管理，不会读取其他能力的数据。</p>
        {entries.length === 0 ? (
          <p role="status">当前没有匹配的能力设置。</p>
        ) : (
          entries.map((entry) => (
            <ActionButton
              key={entry.pluginId}
              onClick={() => {
                setManage(false);
                ports?.dispatch({
                  type: 'open-plugin-config',
                  pluginId: entry.pluginId,
                  returnSettings: { pane: 'personalization', title: '个性化' },
                });
              }}
            >
              {entry.title}
            </ActionButton>
          ))
        )}
      </SelectionDialog>
    </>
  );
}
function ToolsPage(context: SettingsPageContext) {
  const { ports, call } = usePorts();
  return (
    <BuiltinToolsCenter
      call={call}
      visible={context.visible}
      workspaceId={ports?.workspaceId}
      onExternalTools={() => {
        ports?.dispatch({ type: 'close-settings' });
        ports?.dispatch({ type: 'route', route: 'plugins' });
      }}
    />
  );
}
function ShortcutsPage() {
  const { ports } = usePorts();
  return (
    <AppShortcutSettings
      shortcuts={ports?.appShortcuts ?? DEFAULT_APP_SHORTCUTS}
      onChange={
        ports?.onSaveAppShortcuts ?? (() => Promise.reject(new Error('当前无法保存快捷键。')))
      }
      composerSendShortcut={ports?.composerSendShortcut}
      onSaveComposerSendShortcut={ports?.onSaveComposerSendShortcut}
    />
  );
}
function PermissionsPage(context: SettingsPageContext) {
  const { ports } = usePorts();
  return ports?.security === undefined ? (
    <p role="status">后台服务未连接，权限与执行设置暂不可用。</p>
  ) : (
    <SecurityCenter
      port={ports.security}
      sandboxMode={ports.sandboxMode ?? 'workspace-write'}
      initialTab={context.section === 'rules' ? 'rules' : 'overview'}
    />
  );
}
export const PREFERENCE_SETTINGS_PAGES = defineSettingsPages([
  {
    id: 'user',
    title: '通用',
    description: '通知、应用行为与离开电脑时的工作方式',
    group: 'preferences',
    order: 10,
    items: [
      { id: 'system-notifications', title: '系统通知', keywords: ['通知', '提醒'] },
      { id: 'task-notifications', title: '任务通知', keywords: ['通知', '后台'] },
      { id: 'autostart', title: '登录后自动启动', keywords: ['开机', '启动'] },
      { id: 'keep-awake', title: KEEP_AWAKE_TITLE, keywords: ['锁屏', '休眠'] },
      { id: 'focus-guard', title: '切回窗口时防止误触', keywords: ['窗口', '误触'] },
      { id: 'privacy-screen', title: '隐私屏', keywords: ['遮挡', '隐私'] },
      { id: 'idle-cover', title: '闲置时自动遮挡', keywords: ['闲置', '隐私'] },
      { id: 'idle-minutes', title: '闲置时间', keywords: ['闲置', '分钟'] },
      { id: 'startup-page', title: '启动页面', keywords: ['启动'] },
      { id: 'send-mode', title: '发送方式', keywords: ['回车', '快捷键'] },
    ],
    component: GeneralPage,
  },
  {
    id: 'personalization',
    title: '个性化',
    description: '新任务的默认工作指令与回答语言',
    group: 'preferences',
    order: 30,
    component: PersonalizationPage,
  },
  {
    id: 'shortcuts',
    title: '键盘快捷键',
    description: '应用命令、窗口唤起与发送方式',
    group: 'data-security',
    order: 10,
    component: ShortcutsPage,
  },
  {
    id: 'builtin-tools',
    title: '内置工具',
    description: '管理文件、搜索与命令工具的使用权限',
    group: 'data-security',
    order: 20,
    component: ToolsPage,
  },
  {
    id: 'security',
    title: '权限与执行',
    description: '授权规则、运行防护与审计记录',
    group: 'data-security',
    order: 30,
    component: PermissionsPage,
  },
]);
