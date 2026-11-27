import { saveDesktopBindings } from '@/features/preferences/data/desktop-shortcuts.js';
import type { ComponentProps } from 'react';
import { registerWindowShortcut } from '../../platform/desktop/native-shortcuts.js';

import { type DiagnosticsPort } from '@/features/diagnostics/model/index.js';
import type { SystemPort } from '@/features/diagnostics/index.js';
import { type ArchivedPort } from '@/features/archived/model/index.js';
import { saveAppShortcuts } from '@/features/preferences/data/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { type AppShortcuts } from '@/features/preferences/model/index.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { AppSettings } from '@/app/composition/AppSettings.js';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { SecurityPort } from '@/features/security/model/index.js';
import type { ModelPurposeOption } from '@/features/models/model/index.js';
import { pluginConfigEntries, type PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import type { PluginSettingsPlatform } from '@/app/composition/PluginSettingsPane.js';

/** 插件那一格挂隔离界面要的平台口子：当前工作区与名册取界面本来那一份，不另问宿主。 */
function pluginSettingsPropsOf(
  state: AppState,
  shell: {
    readonly pluginCatalog?: readonly PluginCatalogRow[] | undefined;
    readonly capabilities?: readonly CapabilityRow[] | undefined;
    readonly appearance?: PluginSettingsPlatform['appearance'];
    readonly bridge?: PluginSettingsPlatform['bridge'];
    readonly workspaces?: readonly ListedWorkspace[] | undefined;
  },
): Pick<ComponentProps<typeof AppSettings>, 'pluginCatalog' | 'pluginPlatform' | 'pluginConfigs'> {
  if (shell.pluginCatalog === undefined) {
    return {};
  }
  const workspaces = (shell.workspaces ?? []).map((one) => ({ id: one.id, name: one.name }));
  const current = workspaces.find((one) => one.id === state.workspaceId);
  return {
    pluginCatalog: shell.pluginCatalog,
    pluginConfigs: pluginConfigEntries(shell.pluginCatalog, shell.capabilities ?? []),
    pluginPlatform: {
      appearance: shell.appearance,
      bridge: shell.bridge,
      workspaces,
      ...(current === undefined ? {} : { workspace: current }),
    },
  };
}

function desktopPreferencePropsOf(shell: {
  readonly keepAwake: boolean;
  readonly clientNotifications: boolean;
  readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  readonly onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
}): Pick<
  ComponentProps<typeof AppSettings>,
  'keepAwake' | 'clientNotifications' | 'onSaveKeepAwake' | 'onSaveClientNotifications'
> {
  return {
    keepAwake: shell.keepAwake,
    clientNotifications: shell.clientNotifications,
    ...(shell.onSaveKeepAwake === undefined ? {} : { onSaveKeepAwake: shell.onSaveKeepAwake }),
    ...(shell.onSaveClientNotifications === undefined
      ? {}
      : { onSaveClientNotifications: shell.onSaveClientNotifications }),
  };
}

function modelSettingsPropsOf(shell: {
  readonly models: readonly ListedModel[];
  readonly modelChannels: readonly ListedModelChannel[];
  readonly currentModelId: string | null;
  readonly modelPurposeOptions: readonly ModelPurposeOption[];
}) {
  return {
    models: shell.models,
    modelChannels: shell.modelChannels,
    currentModelId: shell.currentModelId,
    modelPurposeOptions: shell.modelPurposeOptions,
  };
}

/**
 * 设置弹窗要的那一整包入参。
 *
 * 单独一个函数而不是在 `App.tsx` 的 JSX 里逐条摊开：那份文件贴着 `max-lines` 的
 * 500 行上限，而这段映射与它的其余职责毫无关系——它只回答一个问题，「设置页要
 * 显示哪几格、每一格拿什么」。
 *
 * **不给的口子一律不摆那一格**（`AppSettings` 里逐条写着理由）：摆一个存不下去的
 * 输入框、或一个永远转圈的页面，比没有那一格糟得多。
 */
export function settingsPanelPropsOf(
  state: AppState,
  dispatch: (action: AppAction) => void,
  shell: {
    readonly models: readonly ListedModel[];
    readonly modelChannels: readonly ListedModelChannel[];
    readonly currentModelId: string | null;
    readonly modelPurposeOptions: readonly ModelPurposeOption[];
    readonly lastError: string;
    readonly userName: string;
    readonly keepAwake: boolean;
    readonly clientNotifications: boolean;
    readonly onModelAction: (method: string, params: Record<string, unknown>) => Promise<unknown>;
    readonly onSaveName: (displayName: string) => void | Promise<void>;
    readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
    readonly onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
    readonly onSaveComposerSendShortcut?:
      ((shortcut: ComposerSendShortcut) => void | Promise<void>) | undefined;
    readonly diagnostics?: DiagnosticsPort | undefined;
    readonly system?: SystemPort | undefined;
    readonly archived?: ArchivedPort | undefined;
    readonly workspaces?: readonly ListedWorkspace[] | undefined;
    readonly security?: SecurityPort | undefined;
    readonly pluginCatalog?: readonly PluginCatalogRow[] | undefined;
    readonly capabilities?: readonly CapabilityRow[] | undefined;
    readonly appearance?: PluginSettingsPlatform['appearance'];
    readonly bridge?: PluginSettingsPlatform['bridge'];
  },
): ComponentProps<typeof AppSettings> {
  const port = shell.diagnostics;
  return {
    workspaceId: state.workspaceId,
    initialSection: state.settingsSection,
    system: shell.system,
    initialPane: state.settingsPane ?? 'user',
    dispatch,
    appShortcuts: state.appShortcuts,
    onSaveAppShortcuts: async (shortcuts: AppShortcuts) => {
      if (shell.bridge === undefined) {
        throw new Error('后台服务未连接，快捷键未保存。');
      }
      await saveDesktopBindings(
        (method, params) => shell.bridge!.call(method, params),
        state.appShortcuts,
        shortcuts,
        registerWindowShortcut,
      );
      dispatch({ type: 'app-shortcuts', shortcuts });
      saveAppShortcuts(shortcuts);
    },
    ...modelSettingsPropsOf(shell),
    modelPurposeOptions: shell.modelPurposeOptions,
    lastError: shell.lastError,
    onModelAction: shell.onModelAction,
    storageConnectionKey: shell.bridge,
    storageCall:
      shell.bridge === undefined
        ? undefined
        : (method, params) => shell.bridge!.call(method, params),
    displayName: shell.userName,
    onSaveName: shell.onSaveName,
    ...desktopPreferencePropsOf(shell),
    ...(shell.onSaveComposerSendShortcut === undefined
      ? {}
      : {
          composerSendShortcut: state.composerSendShortcut,
          onSaveComposerSendShortcut: async (shortcut: ComposerSendShortcut) => {
            await shell.onSaveComposerSendShortcut?.(shortcut);
            dispatch({ type: 'composer-send-shortcut', shortcut });
          },
        }),
    ...(port === undefined
      ? {}
      : {
          onLoadStats: port.loadStats,
          onCheckDoctor: port.checkDoctor,
          onInspectRun: port.inspectRun,
          failedRuns: port.failedRuns,
          onReplaySession: port.replaySession,
          /*
           * 挑得出来的会话，**用的就是界面本来那一份**（`session.list` 灌回来的那个）。
           * 诊断页再问一次同一个方法等于第二份真相——两份迟早对不上，而没有任何东西
           * 会报错。顺序原样传：它是标识字典序，不是时间顺序，这件事由界面说出来。
           */
          replaySessions: state.sessions,
        }),
    /*
     * 归档页要三样：端口、工作区名册（把标识画成名字）和"当前工作区是哪一个"。
     * 后两样从状态里取，不另问一次宿主——第二份真相迟早与侧栏那份对不上。
     */
    ...(shell.archived === undefined
      ? {}
      : {
          archived: shell.archived,
          workspaces: shell.workspaces ?? [],
          workspaceId: state.workspaceId,
        }),
    ...(shell.security === undefined
      ? {}
      : { security: shell.security, sandboxMode: state.sandboxMode }),
    ...pluginSettingsPropsOf(state, shell),
  };
}
