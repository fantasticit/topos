import type { ComponentProps } from 'react';
import { registerWindowShortcut } from '../../platform/desktop/native-shortcuts.js';

import { type DiagnosticsPort } from '@/features/diagnostics/model/index.js';
import { type MemoryPort } from '@/features/memory/model/index.js';
import { saveAppShortcuts } from '@/features/preferences/data/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { type AppShortcuts } from '@/features/preferences/model/index.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import type { AppSettings } from '@/app/composition/AppSettings.js';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { SecurityPort } from '@/features/security/model/index.js';
import type { HostActions } from '@/app/composition/host-actions.js';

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
    readonly lastError: string;
    readonly userName: string;
    readonly keepAwake: boolean;
    readonly clientNotifications: boolean;
    readonly onModelAction: (method: string, params: Record<string, unknown>) => Promise<unknown>;
    readonly onSaveName: (displayName: string) => void;
    readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
    readonly onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
    readonly onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
    readonly actions?: HostActions | undefined;
    readonly diagnostics?: DiagnosticsPort | undefined;
    readonly memory?: MemoryPort | undefined;
    readonly security?: SecurityPort | undefined;
  },
): ComponentProps<typeof AppSettings> {
  const port = shell.diagnostics;
  return {
    scheme: state.scheme,
    initialPane: state.settingsPane ?? 'appearance',
    font: state.font,
    typeSize: state.typeSize,
    skin: state.skin,
    skins: state.skins,
    dispatch,
    appShortcuts: state.appShortcuts,
    onSaveAppShortcuts: async (shortcuts: AppShortcuts) => {
      if (shortcuts.toggleWindow !== state.appShortcuts.toggleWindow) {
        await registerWindowShortcut(shortcuts.toggleWindow);
      }
      dispatch({ type: 'app-shortcuts', shortcuts });
      saveAppShortcuts(shortcuts);
    },
    models: shell.models,
    modelChannels: shell.modelChannels,
    currentModelId: shell.currentModelId,
    lastError: shell.lastError,
    onModelAction: shell.onModelAction,
    displayName: shell.userName,
    onSaveName: shell.onSaveName,
    keepAwake: shell.keepAwake,
    clientNotifications: shell.clientNotifications,
    ...(shell.onSaveKeepAwake === undefined ? {} : { onSaveKeepAwake: shell.onSaveKeepAwake }),
    ...(shell.onSaveClientNotifications === undefined
      ? {}
      : { onSaveClientNotifications: shell.onSaveClientNotifications }),
    ...(shell.onSaveComposerSendShortcut === undefined
      ? {}
      : {
          composerSendShortcut: state.composerSendShortcut,
          onSaveComposerSendShortcut: (shortcut: ComposerSendShortcut) => {
            dispatch({ type: 'composer-send-shortcut', shortcut });
            shell.onSaveComposerSendShortcut?.(shortcut);
          },
        }),
    ...(shell.actions === undefined ? {} : {}),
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
          onLoadDiagnosticsTargets: port.loadDiagnosticsTargets,
          onExportDiagnostics: port.exportDiagnostics,
          onRevealDiagnosticsExport: port.revealDiagnosticsExport,
        }),
    ...(shell.memory === undefined ? {} : { memory: shell.memory }),
    ...(shell.security === undefined
      ? {}
      : { security: shell.security, sandboxMode: state.sandboxMode }),
  };
}
