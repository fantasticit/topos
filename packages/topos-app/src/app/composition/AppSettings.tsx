import { WorkspaceCenter } from '@/features/workspaces/ui/WorkspaceCenter.js';
import { PREFERENCE_SETTINGS_PAGES, PreferencePageProvider } from './preference-pages.js';
import { SettingsShell } from './SettingsShell.js';
import { activeCatalogSurfaces } from '@/features/capabilities/data/index.js';
import { useSurfaceNavigation } from './use-surface-navigation.js';
import { useMemo, useCallback } from 'react';
import { SYSTEM_SETTINGS_PAGES } from './system-settings-pages.js';
import {
  StorageDiagnosticsEntry,
  SystemSettingsProvider,
  type SystemPort,
} from '@/features/diagnostics/index.js';
import { taskSettingsPages } from '@/features/conversation/ui/tasks/settings-pages.js';
import { useStorageSettingsPages } from '@/features/storage/index.js';
import type { StorageCall } from '@/features/storage/data/storage-port.js';
import {
  defineSettingsPages,
  useSettingsPages,
  type SettingsPageRegistration,
} from './settings-registry.js';
import { Button } from '@topos/ui/controls.js';
import type { SecurityPort } from '@/features/security/model/index.js';
import { SecurityCenter } from '@/features/security/index.js';

import { ArchivedTasksPane } from '@/features/archived/index.js';
import type { ArchivedPort } from '@/features/archived/model/index.js';
import type { ReplaySessionRef } from '@/features/diagnostics/index.js';
import { DiagnosticsCenter, ProfileCenter } from '@/features/diagnostics/index.js';
import type { RunRecord } from '@/features/diagnostics/model/index.js';
import { type DoctorReport, type StatsOverview } from '@/features/diagnostics/model/index.js';
import { MODEL_SETTINGS_PAGES, ModelSettingsProvider } from '@/features/models/index.js';
import type { ModelPurposeOption } from '@/features/models/model/index.js';
import { AppShortcutSettings, GeneralCenter } from '@/features/preferences/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { DEFAULT_APP_SHORTCUTS, type AppShortcuts } from '@/features/preferences/model/index.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { RunDetail, SessionReplay } from '@topos/core/observability';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import {
  pluginSettingsPanesOf,
  settingsNavOf,
  type PlatformSettingsPane,
  type SettingsPane,
} from '@/app/composition/settings-nav.js';
import { useSettingsPane } from '@/app/composition/use-settings-pane.js';
import type { PluginSettingsPlatform } from '@/app/composition/PluginSettingsPane.js';
import { RetainedSettingsSurfaces } from '@/app/composition/RetainedSettingsSurfaces.js';
import type { PluginCatalogRow, PluginConfigEntry } from '@/features/capabilities/data/index.js';

/**
 * 诊断页那几格**可给可不给**的口子。
 *
 * 抽出来是行数与复杂度逼出来的（`AppSettings` 顶着圈复杂度上限），但它本来也该有
 * 个名字：这三条共用同一条规矩——**不给就不摆那一段**，而不是摆一个点了没反应的东西。
 */

function ShortcutPane(props: {
  pane: SettingsPane;
  appShortcuts: AppShortcuts;
  onSaveAppShortcuts: (shortcuts: AppShortcuts) => void | Promise<void>;
  composerSendShortcut?: ComposerSendShortcut | undefined;
  onSaveComposerSendShortcut?:
    ((shortcut: ComposerSendShortcut) => void | Promise<void>) | undefined;
}) {
  if (props.pane !== 'shortcuts') {
    return null;
  }
  return (
    <AppShortcutSettings
      shortcuts={props.appShortcuts}
      onChange={props.onSaveAppShortcuts}
      composerSendShortcut={props.composerSendShortcut}
      onSaveComposerSendShortcut={props.onSaveComposerSendShortcut}
    />
  );
}

function availablePanes(props: {
  readonly onSaveComposerSendShortcut?:
    ((shortcut: ComposerSendShortcut) => void | Promise<void>) | undefined;
  readonly archived?: ArchivedPort | undefined;
  readonly onSaveName?: ((displayName: string) => void | Promise<void>) | undefined;
  readonly onLoadStats?: (() => Promise<StatsOverview>) | undefined;
  readonly onCheckDoctor?: (() => Promise<DoctorReport>) | undefined;
  readonly onInspectRun?:
    ((query: { sessionId: string; runId: string }) => Promise<RunDetail>) | undefined;
  readonly security?: SecurityPort | undefined;
}): readonly PlatformSettingsPane[] {
  return [
    ...(props.onSaveName === undefined ? [] : (['user'] as const)),
    'shortcuts',
    'model',
    ...(props.onLoadStats === undefined ? [] : (['profile'] as const)),
    /*
     * **不给端口就不摆这一格**（与本文件其余几格同一条）：摆一个永远转圈的列表，
     * 比没有那一格糟得多。归档页的入口只有这里，见
     * `openspec/changes/topos-archived-tasks/design.md` 的 v2 裁决。
     */
    ...(props.archived === undefined ? [] : (['archived'] as const)),
    ...(props.security === undefined ? [] : (['security'] as const)),
    ...(props.onCheckDoctor === undefined || props.onInspectRun === undefined
      ? []
      : (['diagnostics'] as const)),
  ];
}

export function AppSettings(props: {
  /**
   * 设置壳此刻是否打开。首次打开后常驻，关闭时访问过的栏目保留输入并退出交互。
   * 不给即打开。
   */
  open?: boolean;
  storageCall?: StorageCall | undefined;
  storageConnectionKey?: object | undefined;
  initialPane?: SettingsPane;
  initialSection?: string | undefined;
  pages?: readonly SettingsPageRegistration[];
  system?: SystemPort | undefined;
  /** 保留给通用设置容器的颜色方案；不再用于装配主题插件页。 */
  scheme?: AppState['scheme'];
  dispatch: (action: AppAction) => void;
  appShortcuts?: AppShortcuts;
  onSaveAppShortcuts?: ((shortcuts: AppShortcuts) => void) | undefined;
  composerSendShortcut?: ComposerSendShortcut;
  onSaveComposerSendShortcut?:
    ((shortcut: ComposerSendShortcut) => void | Promise<void>) | undefined;
  models?: readonly ListedModel[];
  modelChannels?: readonly ListedModelChannel[];
  /** 这一刻在用的那个模型档案。**不给即不标**——猜一个"当前"比不标更糟。 */
  currentModelId?: string | null | undefined;
  modelPurposeOptions?: readonly ModelPurposeOption[] | undefined;
  lastError?: string;
  onModelAction?: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /**
   * 用户希望被怎么称呼，与保存它的口子。
   *
   * **`onSaveName` 不给就不摆这一格**：摆一个存不下去的输入框，比没有这一格糟得多。
   */
  displayName?: string | undefined;
  onSaveName?: ((displayName: string) => void | Promise<void>) | undefined;
  keepAwake?: boolean;
  clientNotifications?: boolean;
  onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
  /**
   * 去问一次使用统计。**不给就不摆「使用概览」那一格**——同上一条：摆一个永远转圈的
   * 页面，比没有那一格糟得多。没连上宿主时它本来就答不出任何数字。
   */
  onLoadStats?: (() => Promise<StatsOverview>) | undefined;
  /** 跑一遍环境自检。不给即不摆「诊断」那一格。 */
  onCheckDoctor?: (() => Promise<DoctorReport>) | undefined;
  /** 按 `runId` 取一次运行的明细。 */
  onInspectRun?: ((query: { sessionId: string; runId: string }) => Promise<RunDetail>) | undefined;
  /** 这个客户端见过的、没能好好收场的运行。 */
  failedRuns?: readonly RunRecord[] | undefined;
  /** 把一条会话摊成它的每一次运行。**不给就不摆诊断页那第四段**。 */
  onReplaySession?: ((query: { sessionId: string }) => Promise<SessionReplay>) | undefined;
  /** 回放那一段挑得出来的会话，按宿主给的顺序。 */
  replaySessions?: readonly ReplaySessionRef[] | undefined;
  /** 已归档任务那一格。**不给即不摆那一格**（`availablePanes`）。 */
  archived?: ArchivedPort | undefined;
  /** 归档页要它把工作区标识画成名字，也要它知道"当前工作区"是哪一个。 */
  workspaces?: readonly ListedWorkspace[] | undefined;
  workspaceId?: string | undefined;
  /** 审批治理端口。不给即不摆安全中心。 */
  security?: SecurityPort | undefined;
  /** 当前运行沙箱，用于在安全概览中明确展示实际边界。 */
  sandboxMode?: AppState['sandboxMode'] | undefined;
  /** 插件目录：其中 `settingsPlacement: 'pane'` 的界面各占一格（U16）。不给即一格都没有。 */
  pluginCatalog?: readonly PluginCatalogRow[] | undefined;
  pluginConfigs?: readonly PluginConfigEntry[] | undefined;
  /** 插件那一格挂隔离界面要的平台口子。 */
  pluginPlatform?: PluginSettingsPlatform | undefined;
}) {
  const open = props.open !== false;
  const { system, dispatch } = props;
  const systemSources = useMemo(() => props.modelChannels ?? [], [props.modelChannels]);
  const systemTasks = useMemo(
    () =>
      (props.replaySessions ?? []).map((one) => ({ ...one, workspaceId: props.workspaceId ?? '' })),
    [props.replaySessions, props.workspaceId],
  );
  const openSystemTask = useCallback(
    async (task: { workspaceId: string; sessionId: string }) => {
      await system?.request('workspace.select', { workspaceId: task.workspaceId });
      dispatch({ type: 'workspace', workspaceId: task.workspaceId });
      dispatch({ type: 'select-session', sessionId: task.sessionId });
      dispatch({ type: 'close-settings' });
    },
    [system, dispatch],
  );
  const contributed = useSettingsPages();
  // 存储页由其能力模块持有，优先于外部提供的同 id 页；其余模块页仅在外部未提供时补位。
  const routes = useMemo(
    () => activeCatalogSurfaces(props.pluginCatalog ?? [], 'route'),
    [props.pluginCatalog],
  );
  const noConfigurations = useMemo(() => [], []);
  const navigation = useSurfaceNavigation({ routes, configEntries: noConfigurations, dispatch });
  const storageLinks = useMemo(
    () =>
      routes
        .filter((surface) => surface.settingsEntry === 'auto-actions')
        .map((surface) => ({
          id: surface.id,
          title: surface.title,
          open: () => {
            dispatch({ type: 'close-settings' });
            navigation.open(navigation.targets[surface.id]!);
          },
        })),
    [routes, navigation, dispatch],
  );
  const storagePages = useStorageSettingsPages(
    props.storageCall,
    props.storageConnectionKey,
    storageLinks,
  );
  const supplied = (props.pages ?? contributed).filter(
    (page) => !storagePages.some((owned) => owned.id === page.id),
  );
  const unsupplied = (page: { id: string }) => !supplied.some((one) => one.id === page.id);
  const pages = defineSettingsPages(
    SYSTEM_SETTINGS_PAGES.filter(unsupplied),
    taskSettingsPages.filter(unsupplied),
    MODEL_SETTINGS_PAGES.filter(unsupplied),
    PREFERENCE_SETTINGS_PAGES.filter(unsupplied),
    supplied,
    storagePages,
    [
      {
        id: 'workspaces',
        title: '工作区',
        description: '管理本机资料目录与任务范围',
        group: 'preferences',
        component: WorkspaceCenter,
      },
    ],
  );
  const navSections = settingsNavOf(
    availablePanes(props),
    pluginSettingsPanesOf(props.pluginCatalog ?? []),
    pages,
  );
  const {
    pane,
    item: current,
    notice,
    pick,
  } = useSettingsPane(props.initialPane ?? 'user', navSections, open);
  const config =
    current?.surface === undefined
      ? undefined
      : props.pluginConfigs?.find((entry) => entry.pluginId === current.surface?.pluginId);
  const close = () => props.dispatch({ type: 'close-settings' });
  return (
    <PreferencePageProvider ports={props}>
      <SystemSettingsProvider
        enabled={open}
        port={props.system}
        sources={systemSources}
        tasks={systemTasks}
        openTask={openSystemTask}
      >
        <ModelSettingsProvider
          value={{
            run: props.onModelAction,
            models: props.models ?? [],
            channels: props.modelChannels ?? [],
            currentModelId: props.currentModelId ?? null,
            purposeOptions: props.modelPurposeOptions,
          }}
        >
          <SettingsShell
            open={open}
            tab={pane}
            section={props.initialSection}
            nav={navSections}
            pages={pages}
            onPick={pick}
            onClose={close}
            notice={notice}
            actions={
              <>
                <StorageDiagnosticsEntry visible={open && pane === 'storage'} />
                {config === undefined ? null : (
                  <Button
                    onClick={() =>
                      props.dispatch({
                        type: 'open-plugin-config',
                        pluginId: config.pluginId,
                        returnSettings: { pane, title: current?.title ?? config.title },
                      })
                    }
                  >
                    插件配置
                  </Button>
                )}
              </>
            }
            renderPage={(tab) => (
              <PlatformPanes pane={tab} props={props} onConfigureModels={() => pick('model')} />
            )}
            retained={
              <RetainedSettingsSurfaces
                open={open}
                nav={navSections}
                pane={pane}
                catalog={props.pluginCatalog ?? []}
                platform={props.pluginPlatform ?? {}}
                onDismiss={close}
              />
            }
          />
        </ModelSettingsProvider>
      </SystemSettingsProvider>
    </PreferencePageProvider>
  );
}

type AppSettingsProps = Parameters<typeof AppSettings>[0];

/** 平台自有栏目（模型、快捷键、通用、资料、诊断、归档、安全）：每格不给端口就不画。 */
function PlatformPanes({
  pane,
  props,
  onConfigureModels,
}: {
  pane: SettingsPane;
  props: AppSettingsProps;
  onConfigureModels: () => void;
}) {
  return (
    <>
      <ShortcutPane
        pane={pane}
        composerSendShortcut={props.composerSendShortcut}
        onSaveComposerSendShortcut={props.onSaveComposerSendShortcut}
        appShortcuts={props.appShortcuts ?? DEFAULT_APP_SHORTCUTS}
        onSaveAppShortcuts={props.onSaveAppShortcuts ?? (() => undefined)}
      />
      {pane === 'user' && props.onSaveName !== undefined ? (
        <GeneralCenter
          {...(props.displayName === undefined ? {} : { displayName: props.displayName })}
          keepAwake={props.keepAwake ?? false}
          clientNotifications={props.clientNotifications ?? true}
          onSaveName={props.onSaveName}
          {...(props.onSaveKeepAwake === undefined
            ? {}
            : { onSaveKeepAwake: props.onSaveKeepAwake })}
          {...(props.onSaveClientNotifications === undefined
            ? {}
            : { onSaveClientNotifications: props.onSaveClientNotifications })}
        />
      ) : null}
      {pane === 'profile' && props.onLoadStats !== undefined ? (
        <ProfileCenter onLoad={props.onLoadStats} />
      ) : null}
      {pane === 'diagnostics' &&
      props.onCheckDoctor !== undefined &&
      props.onInspectRun !== undefined ? (
        <DiagnosticsCenter
          onCheck={props.onCheckDoctor}
          onConfigureModels={onConfigureModels}
          onInspect={props.onInspectRun}
          failedRuns={props.failedRuns ?? []}
          sessions={props.replaySessions ?? []}
          onReplay={props.onReplaySession}
        />
      ) : null}
      {archivedPane(pane, props)}
      {governancePane(pane, props)}
    </>
  );
}

/**
 * 已归档任务那一格。归档页自己管取数与刷新，这里只把端口和工作区名册递进去。
 *
 * **端口缺席即整格不画**（`availablePanes` 已经把它从导航里去掉了，这里是同一条约定的
 * 另一半）：没有宿主连接时摆一个永远转圈的列表，比没有那一格糟得多。
 */
function archivedPane(
  pane: SettingsPane,
  props: Pick<Parameters<typeof AppSettings>[0], 'archived' | 'workspaces' | 'workspaceId'>,
) {
  if (pane !== 'archived' || props.archived === undefined) {
    return null;
  }
  return (
    <ArchivedTasksPane
      port={props.archived}
      workspaceId={props.workspaceId ?? ''}
      workspaces={props.workspaces ?? []}
    />
  );
}

function governancePane(
  pane: SettingsPane,
  props: Pick<Parameters<typeof AppSettings>[0], 'security' | 'sandboxMode' | 'dispatch'>,
) {
  if (pane !== 'security') {
    return null;
  }
  return props.security === undefined ? null : (
    <SecurityCenter
      port={props.security}
      sandboxMode={props.sandboxMode ?? 'workspace-write'}
      onOpenPlugins={() => {
        props.dispatch({ type: 'close-settings' });
        props.dispatch({ type: 'route', route: 'plugins' });
      }}
    />
  );
}
