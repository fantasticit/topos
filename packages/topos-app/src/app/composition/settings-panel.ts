import type { ComponentProps, ReactNode } from 'react';
import { registerWindowShortcut } from '../../platform/desktop/native-shortcuts.js';

import { type DiagnosticsPort } from '@/features/diagnostics/model/index.js';
import { type ArchivedPort } from '@/features/archived/model/index.js';
import { type MemoryPort } from '@/features/memory/model/index.js';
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
import type { ConnectorPort } from '@/features/connectors/model/index.js';
import type { AssistantProfile } from '@/features/connectors/index.js';
import type { ModelPurposeOption } from '@/features/models/model/model-purpose-options.js';

function desktopPreferencePropsOf(shell: {
  readonly keepAwake: boolean;
  readonly petIndependent: boolean;
  readonly clientNotifications: boolean;
  readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  readonly onSavePetIndependent?: ((enabled: boolean) => Promise<void>) | undefined;
  readonly onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
}): Pick<
  ComponentProps<typeof AppSettings>,
  | 'keepAwake'
  | 'petIndependent'
  | 'clientNotifications'
  | 'onSaveKeepAwake'
  | 'onSavePetIndependent'
  | 'onSaveClientNotifications'
> {
  return {
    keepAwake: shell.keepAwake,
    petIndependent: shell.petIndependent,
    clientNotifications: shell.clientNotifications,
    ...(shell.onSaveKeepAwake === undefined ? {} : { onSaveKeepAwake: shell.onSaveKeepAwake }),
    ...(shell.onSavePetIndependent === undefined
      ? {}
      : { onSavePetIndependent: shell.onSavePetIndependent }),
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
    readonly petIndependent: boolean;
    readonly desktopPetEnabled: boolean;
    readonly clientNotifications: boolean;
    readonly onModelAction: (method: string, params: Record<string, unknown>) => Promise<unknown>;
    readonly onSaveName: (displayName: string) => void;
    readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
    readonly onSavePetIndependent?: ((enabled: boolean) => Promise<void>) | undefined;
    readonly onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
    readonly onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
    readonly diagnostics?: DiagnosticsPort | undefined;
    readonly diagnosticsExtensions?: ReactNode;
    readonly memory?: MemoryPort | undefined;
    readonly archived?: ArchivedPort | undefined;
    readonly workspaces?: readonly ListedWorkspace[] | undefined;
    readonly security?: SecurityPort | undefined;
    readonly connectors?: ConnectorPort | undefined;
    readonly onOpenAssistant?: ((assistant: AssistantProfile) => void) | undefined;
  },
): ComponentProps<typeof AppSettings> {
  const port = shell.diagnostics;
  return {
    diagnosticsExtensions: shell.diagnosticsExtensions,
    scheme: state.scheme,
    initialPane:
      state.settingsPane ??
      (shell.connectors?.assistants === undefined ? 'appearance' : 'assistants'),
    font: state.font,
    typeSize: state.typeSize,
    monoFont: state.monoFont,
    codeSize: state.codeSize,
    motion: state.motion,
    fontSmoothing: state.fontSmoothing,
    petVisible: state.petVisible,
    desktopPetEnabled: shell.desktopPetEnabled,
    ...{ selectedPetId: state.selectedPetId, petScale: state.petScale, pets: state.pets },
    skin: state.skin,
    skins: state.skins,
    dispatch,
    ...(shell.connectors?.assistants === undefined || shell.onOpenAssistant === undefined
      ? {}
      : { assistants: shell.connectors, onOpenAssistant: shell.onOpenAssistant }),
    appShortcuts: state.appShortcuts,
    onSaveAppShortcuts: async (shortcuts: AppShortcuts) => {
      if (shortcuts.toggleWindow !== state.appShortcuts.toggleWindow) {
        await registerWindowShortcut(shortcuts.toggleWindow);
      }
      dispatch({ type: 'app-shortcuts', shortcuts });
      saveAppShortcuts(shortcuts);
    },
    ...modelSettingsPropsOf(shell),
    modelPurposeOptions: shell.modelPurposeOptions,
    lastError: shell.lastError,
    onModelAction: shell.onModelAction,
    displayName: shell.userName,
    onSaveName: shell.onSaveName,
    ...desktopPreferencePropsOf(shell),
    ...(shell.onSaveComposerSendShortcut === undefined
      ? {}
      : {
          composerSendShortcut: state.composerSendShortcut,
          onSaveComposerSendShortcut: (shortcut: ComposerSendShortcut) => {
            dispatch({ type: 'composer-send-shortcut', shortcut });
            shell.onSaveComposerSendShortcut?.(shortcut);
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
    ...(shell.memory === undefined ? {} : { memory: shell.memory }),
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
  };
}

export function openAssistantHandlerOf(
  dispatch: (action: AppAction) => void,
  onWorkspace: (workspaceId: string) => void,
): (assistant: AssistantProfile) => void {
  return (assistant) => {
    onWorkspace(assistant.workspaceId);
    dispatch({ type: 'workspace', workspaceId: assistant.workspaceId });
    dispatch({ type: 'sandbox', sandboxMode: assistant.sandboxMode });
    dispatch({ type: 'select-session', sessionId: assistant.sessionId });
    dispatch({ type: 'close-settings' });
  };
}

export function assistantSettingsOf(
  connectors: ConnectorPort | undefined,
  dispatch: (action: AppAction) => void,
  onWorkspace: (workspaceId: string) => void,
) {
  return { connectors, onOpenAssistant: openAssistantHandlerOf(dispatch, onWorkspace) };
}
