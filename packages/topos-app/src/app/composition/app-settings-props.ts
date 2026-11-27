import { type SystemPort } from '@/features/diagnostics/index.js';

import type { StorageCall } from '@/features/storage/data/index.js';
import { type SettingsPageRegistration } from './settings-registry.js';

import type { SecurityPort } from '@/features/security/model/index.js';

import type { ArchivedPort } from '@/features/archived/model/index.js';
import type { ReplaySessionRef } from '@/features/diagnostics/index.js';

import type { RunRecord } from '@/features/diagnostics/model/index.js';
import { type DoctorReport, type StatsOverview } from '@/features/diagnostics/model/index.js';

import type { ModelPurposeOption } from '@/features/models/model/index.js';

import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { type AppShortcuts } from '@/features/preferences/model/index.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { RunDetail, SessionReplay } from '@topos/core/observability';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { type SettingsPane } from '@/app/composition/settings-nav.js';

import type { PluginSettingsPlatform } from '@/app/composition/PluginSettingsPane.js';

import type { PluginCatalogRow, PluginConfigEntry } from '@/features/capabilities/data/index.js';

export type AppSettingsProps = {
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
};
