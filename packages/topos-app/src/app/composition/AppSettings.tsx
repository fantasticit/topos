import { Archive, Plug } from 'lucide-react';
import {
  PluginSettingsDirectory,
  TaskSettingsPage,
  TaskSettingsProvider,
} from './SettingsDirectory.js';
import { pluginConfigIdOf, pluginConfigPaneOf } from '@/features/capabilities/data/index.js';
import { settingsTargetOf } from './settings-target.js';
import { WorkspaceSettingsPage } from './workspace-settings-page.js';
import { DISTRIBUTION_LICENSES } from '@/features/diagnostics/data/index.js';
import type { AppSettingsProps } from './app-settings-props.js';
import { PREFERENCE_SETTINGS_PAGES, PreferencePageProvider } from './preference-pages.js';
import { SettingsShell } from './SettingsShell.js';
import { activeCatalogSurfaces } from '@/features/capabilities/data/index.js';
import { useSurfaceNavigation } from './use-surface-navigation.js';
import { useMemo, useCallback } from 'react';
import { SYSTEM_SETTINGS_PAGES } from './system-settings-pages.js';
import { SystemSettingsProvider } from '@/features/diagnostics/index.js';
import { taskSettingsPages } from '@/features/conversation/index.js';
import { useStorageSettingsPages } from './storage-settings-pages.js';

import { defineSettingsPages, useSettingsPages } from './settings-registry.js';
import type { SecurityPort } from '@/features/security/model/index.js';
import { SecurityCenter } from '@/features/security/index.js';

import { ArchivedTasksPane } from '@/features/archived/index.js';
import type { ArchivedPort } from '@/features/archived/model/index.js';

import { DiagnosticsCenter } from '@/features/diagnostics/index.js';

import { type DoctorReport, type StatsOverview } from '@/features/diagnostics/model/index.js';
import {
  MODEL_SETTINGS_PAGES,
  ModelSettingsProvider,
  ProviderSourceLogo,
} from '@/features/models/index.js';

import { AppShortcutSettings, GeneralCenter } from '@/features/preferences/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { DEFAULT_APP_SHORTCUTS, type AppShortcuts } from '@/features/preferences/model/index.js';

import type { RunDetail } from '@topos/core/observability';

import {
  pluginSettingsPanesOf,
  settingsNavOf,
  type PlatformSettingsPane,
  type SettingsPane,
} from '@/app/composition/settings-nav.js';
import { useSettingsPane } from '@/app/composition/use-settings-pane.js';

import { RetainedSettingsSurfaces } from '@/app/composition/RetainedSettingsSurfaces.js';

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

export function AppSettings(props: AppSettingsProps) {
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
  const navigation = useSurfaceNavigation({
    routes,
    configEntries: props.pluginConfigs ?? noConfigurations,
    dispatch,
  });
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
  const primaryPages = defineSettingsPages(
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
        group: 'data-security',
        order: 80,
        component: WorkspaceSettingsPage,
      },
    ],
  );
  const directoryItems = settingsNavOf(availablePanes(props), [], primaryPages).flatMap(
    (group) => group.items,
  );
  const pages = defineSettingsPages(primaryPages, [
    {
      id: 'plugins',
      icon: <Plug size={15} strokeWidth={1.8} />,
      title: '插件',
      description: '管理已安装插件提供的设置',
      group: 'data-security',
      order: 85,
      component: () => (
        <PluginSettingsDirectory
          catalog={props.pluginCatalog ?? []}
          configure={(pluginId) =>
            dispatch({
              type: 'open-plugin-config',
              pluginId,
              returnSettings: { pane: 'plugins', title: '插件' },
            })
          }
        />
      ),
    },
    {
      id: 'task-management',
      icon: <Archive size={15} strokeWidth={1.8} />,
      title: '任务管理',
      description: '任务历史、导入与运行提醒',
      group: 'data-security',
      order: 50,
      keywords: ['已归档', '任务导入', '自动归档', '自动操作'],
      component: TaskSettingsPage,
    },
  ]);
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
  } = useSettingsPane(
    settingsTargetOf(props.initialPane ?? 'user', props.initialSection).tab,
    navSections,
    open,
  );

  const close = () => props.dispatch({ type: 'close-settings' });
  return (
    <TaskSettingsProvider
      value={{
        items: directoryItems,
        call: props.storageCall,
        connectionKey: props.storageConnectionKey,
      }}
    >
      <PreferencePageProvider ports={props}>
        <SystemSettingsProvider
          loadStats={props.onLoadStats}
          distributionLicenses={DISTRIBUTION_LICENSES}
          enabled={open}
          port={props.system}
          renderSourceIcon={(sourceKey, name) => (
            <ProviderSourceLogo sourceKey={sourceKey} name={name} />
          )}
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
              section={settingsTargetOf(props.initialPane ?? 'user', props.initialSection).section}
              nav={navSections}
              pages={pages}
              onPick={(tab, section) => {
                pick(tab);
                props.dispatch({
                  type: 'open-settings',
                  pane: tab,
                  ...(section === undefined ? {} : { section }),
                });
              }}
              onClose={close}
              notice={notice}
              renderPage={(tab) => (
                <PlatformPanes pane={tab} props={props} onConfigureModels={() => pick('model')} />
              )}
              retained={
                <RetainedSettingsSurfaces
                  open={open}
                  nav={navSections}
                  pane={pane}
                  catalog={props.pluginCatalog ?? []}
                  platform={{
                    ...props.pluginPlatform,
                    navigation: {
                      targets: navigation.targets,
                      open(handle) {
                        const pluginPane = pluginConfigPaneOf(
                          handle,
                          props.pluginConfigs ?? noConfigurations,
                        );
                        const pluginId = pluginConfigIdOf(handle);
                        if (pluginPane !== null) {
                          pick(pluginPane);
                        } else if (
                          pluginId !== null &&
                          props.pluginConfigs?.some((entry) => entry.pluginId === pluginId)
                        ) {
                          dispatch({
                            type: 'open-plugin-config',
                            pluginId,
                            returnSettings: { pane, title: current?.title ?? '' },
                          });
                        } else {
                          navigation.open(handle);
                        }
                      },
                    },
                  }}
                  onDismiss={close}
                />
              }
            />
          </ModelSettingsProvider>
        </SystemSettingsProvider>
      </PreferencePageProvider>
    </TaskSettingsProvider>
  );
}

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
