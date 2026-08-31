import { useState } from 'react';
import { Button, Modal } from 'antd';
import { X } from 'lucide-react';
import type { UiServicesFactory } from '@topos/ui-extension';

import type { Appearance } from './appearance.js';
import type { AppAction, AppState } from './app-state.js';
import type { ListedModel } from './live-state.js';
import type { RunDetail, SessionReplay } from '@topos/core/observability';
import type { ReplaySessionRef } from './ReplayCenter.js';
import { ModelCenter } from './ModelCenter.js';
import { UserCenter } from './UserCenter.js';
import { ProfileCenter } from './ProfileCenter.js';
import { DiagnosticsCenter } from './DiagnosticsCenter.js';
import { AppShortcutSettings } from './AppShortcutSettings.js';
import { DEFAULT_APP_SHORTCUTS, type AppShortcuts } from './app-shortcuts.js';
import type { ComposerSendShortcut } from './composer-shortcut.js';
import type {
  DiagnosticsExportView,
  DiagnosticsSelectionView,
  DiagnosticsTargetsView,
} from './diagnostics-view.js';
import type { DoctorReport, StatsOverview } from './observability-commands.js';
import type { RunRecord } from './run-ledger.js';
import type { SkinManifest } from './skin.js';
import nav from './nav-item.module.css';
import styles from './app-settings.module.css';
import { PluginMountPoint, useUiContributions } from './ui-extensions.js';

type SettingsPane = 'shortcuts' | 'model' | 'user' | 'profile' | 'diagnostics';

/**
 * 诊断页那几格**可给可不给**的口子。
 *
 * 抽出来是行数与复杂度逼出来的（`AppSettings` 顶着圈复杂度上限），但它本来也该有
 * 个名字：这三条共用同一条规矩——**不给就不摆那一段**，而不是摆一个点了没反应的东西。
 */
function optionalDiagnostics(props: {
  readonly onReplaySession?: ((query: { sessionId: string }) => Promise<SessionReplay>) | undefined;
  readonly onLoadDiagnosticsTargets?: (() => Promise<DiagnosticsTargetsView>) | undefined;
  readonly onExportDiagnostics?:
    ((selection: DiagnosticsSelectionView) => Promise<DiagnosticsExportView>) | undefined;
  readonly onRevealDiagnosticsExport?: (() => Promise<void>) | undefined;
}): {
  onReplay?: (query: { sessionId: string }) => Promise<SessionReplay>;
  onLoadDiagnosticsTargets?: () => Promise<DiagnosticsTargetsView>;
  onExportDiagnostics?: (selection: DiagnosticsSelectionView) => Promise<DiagnosticsExportView>;
  onRevealDiagnosticsExport?: () => Promise<void>;
} {
  /*
   * **导出那一段要两个口子齐了才摆**：只有导出而列不出清单的话，用户点开的是一个
   * 永远转圈的弹窗——比没有那颗钮糟得多。
   */
  const exportable =
    props.onLoadDiagnosticsTargets !== undefined && props.onExportDiagnostics !== undefined;
  return {
    ...(props.onReplaySession === undefined ? {} : { onReplay: props.onReplaySession }),
    ...(exportable
      ? {
          onLoadDiagnosticsTargets: props.onLoadDiagnosticsTargets,
          onExportDiagnostics: props.onExportDiagnostics,
        }
      : {}),
    ...(props.onRevealDiagnosticsExport === undefined
      ? {}
      : { onRevealDiagnosticsExport: props.onRevealDiagnosticsExport }),
  };
}

/** 每一格的标题。**一处定义**：导航按钮与右侧表头各写一遍必然漂移。 */
const PANE_TITLES: Readonly<Record<SettingsPane, string>> = {
  shortcuts: '快捷键',
  model: '模型',
  user: '资料',
  profile: '使用概览',
  diagnostics: '诊断',
};

const PANE_DESCRIPTIONS: Readonly<Record<SettingsPane, string>> = {
  shortcuts: '全局操作与输入方式',
  model: '模型档案与默认模型',
  user: '本地个性化称呼',
  profile: '本机任务与用量统计',
  diagnostics: '环境、运行与故障检查',
};

function ShortcutPane(props: {
  pane: SettingsPane;
  appShortcuts: AppShortcuts;
  onSaveAppShortcuts: (shortcuts: AppShortcuts) => void;
}) {
  if (props.pane !== 'shortcuts') {
    return null;
  }
  return <AppShortcutSettings shortcuts={props.appShortcuts} onChange={props.onSaveAppShortcuts} />;
}

function availablePanes(props: {
  readonly onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  readonly onSaveName?: ((displayName: string) => void) | undefined;
  readonly onLoadStats?: (() => Promise<StatsOverview>) | undefined;
  readonly onCheckDoctor?: (() => Promise<DoctorReport>) | undefined;
  readonly onInspectRun?:
    ((query: { sessionId: string; runId: string }) => Promise<RunDetail>) | undefined;
}): readonly SettingsPane[] {
  return [
    ...(props.onSaveName === undefined ? [] : (['user'] as const)),
    'shortcuts',
    'model',
    ...(props.onLoadStats === undefined ? [] : (['profile'] as const)),
    ...(props.onCheckDoctor === undefined || props.onInspectRun === undefined
      ? []
      : (['diagnostics'] as const)),
  ];
}

export function AppSettings(props: {
  uiServices?: UiServicesFactory | undefined;
  workspaceId?: string | undefined;
  scheme: AppState['scheme'];
  font?: Appearance['font'];
  typeSize?: Appearance['typeSize'];
  skin?: SkinManifest;
  skins?: readonly SkinManifest[];
  dispatch: (action: AppAction) => void;
  appShortcuts?: AppShortcuts;
  onSaveAppShortcuts?: ((shortcuts: AppShortcuts) => void) | undefined;
  composerSendShortcut?: ComposerSendShortcut;
  onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  models?: readonly ListedModel[];
  /** 这一刻在用的那个模型档案。**不给即不标**——猜一个"当前"比不标更糟。 */
  currentModelId?: string | null | undefined;
  lastError?: string;
  onSaveModel?: (draft: Record<string, unknown>) => void;
  /**
   * 用户希望被怎么称呼，与保存它的口子。
   *
   * **`onSaveName` 不给就不摆这一格**：摆一个存不下去的输入框，比没有这一格糟得多。
   */
  displayName?: string | undefined;
  onSaveName?: ((displayName: string) => void) | undefined;
  /**
   * 去问一次使用统计。**不给就不摆「资料」那一格**——同上一条：摆一个永远转圈的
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
  /** 列出可导出的定时任务与对话。**与下一条要齐了才摆第五段**。 */
  onLoadDiagnosticsTargets?: (() => Promise<DiagnosticsTargetsView>) | undefined;
  /** 导出挑中的那些。**不给就不摆诊断页那第五段**，与回放那一条同规矩。 */
  onExportDiagnostics?:
    ((selection: DiagnosticsSelectionView) => Promise<DiagnosticsExportView>) | undefined;
  /** 打开那份文件所在的位置。不给即只摆路径，不摆那颗钮。 */
  onRevealDiagnosticsExport?: (() => Promise<void>) | undefined;
  /** 长期记忆的读取与编辑口子。不给即不摆一个无法读取内容的空页。 */
}) {
  const models = props.models ?? [];
  const pluginSections = useUiContributions('settings.section', 'root');
  const [pane, setPane] = useState<SettingsPane>('shortcuts');
  const [pluginPane, setPluginPane] = useState<string | undefined>(
    () => pluginSections.find((section) => (section.order ?? 0) < 0)?.id,
  );
  const activePlugin = pluginSections.find((section) => section.id === pluginPane);
  /*
   * **摆得出来的那几格**。少了这张表，导航按钮与右侧内容各判各的可用性，
   * 而判歪的那一次形态是：按钮在、点进去一片空白。
   */
  const panes = availablePanes(props);
  const builtinItems = panes.map((id) => ({ id, label: PANE_TITLES[id], builtin: true }));
  const items = [
    ...builtinItems.filter((item) => item.id === 'user'),
    ...pluginSections
      .filter((section) => (section.order ?? 0) < 0)
      .map(({ id, label }) => ({ id, label, builtin: false })),
    ...builtinItems.filter((item) => item.id !== 'diagnostics' && item.id !== 'user'),
    ...pluginSections
      .filter((section) => (section.order ?? 0) >= 0)
      .map(({ id, label }) => ({ id, label, builtin: false })),
    ...builtinItems.filter((item) => item.id === 'diagnostics'),
  ];
  return (
    <Modal
      open
      footer={null}
      closable={false}
      width={880}
      centered
      classNames={{ container: styles.shell ?? '' }}
      styles={{ container: { padding: 0, overflow: 'hidden' } }}
    >
      <div data-overlay="settings" className={styles.overlay}>
        <aside className={styles.nav}>
          <div className={styles.navHead}>设置</div>
          {items.map((item) => (
            <Button
              key={item.id}
              type="text"
              block
              className={nav.item ?? ''}
              data-settings-pane={item.id}
              data-active={String((pluginPane ?? pane) === item.id)}
              onClick={() => {
                if (item.builtin) {
                  setPane(item.id as SettingsPane);
                  setPluginPane(undefined);
                } else {
                  setPluginPane(item.id);
                }
              }}
            >
              <span className={styles.navItem}>
                <strong>{item.label}</strong>
              </span>
            </Button>
          ))}
        </aside>
        <section className={styles.body}>
          {/*
           * 标题与关闭按钮**在滚动区外面**。此前它们和正文同住一块 `overflow-y: auto`
           * 里，于是内容一长，用户往下滚就再也够不着那枚关闭按钮了。
           */}
          <header className={styles.header} data-settings-header="true">
            <div className={styles.headerCopy}>
              <strong>{activePlugin?.label ?? PANE_TITLES[pane]}</strong>
              <span>{activePlugin?.description ?? PANE_DESCRIPTIONS[pane]}</span>
            </div>
            <Button
              type="text"
              aria-label="关闭设置"
              data-close-settings="true"
              icon={<X size={16} />}
              onClick={() => {
                props.dispatch({ type: 'close-settings' });
              }}
            />
          </header>
          <div className={styles.content} data-settings-scroll="true">
            {activePlugin === undefined ? (
              <>
                {pane === 'model' ? (
                  <ModelCenter
                    models={models}
                    {...(props.currentModelId === undefined
                      ? {}
                      : { currentModelId: props.currentModelId })}
                    {...(props.onSaveModel === undefined ? {} : { onSaveModel: props.onSaveModel })}
                  />
                ) : null}
                <ShortcutPane
                  pane={pane}
                  appShortcuts={props.appShortcuts ?? DEFAULT_APP_SHORTCUTS}
                  onSaveAppShortcuts={props.onSaveAppShortcuts ?? (() => undefined)}
                />
                {pane === 'user' && props.onSaveName !== undefined ? (
                  <UserCenter
                    {...(props.displayName === undefined ? {} : { displayName: props.displayName })}
                    onSaveName={props.onSaveName}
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
                    onInspect={props.onInspectRun}
                    failedRuns={props.failedRuns ?? []}
                    sessions={props.replaySessions ?? []}
                    {...optionalDiagnostics(props)}
                  />
                ) : null}
              </>
            ) : (
              <PluginMountPoint
                contribution={activePlugin}
                input={{ workspaceId: props.workspaceId ?? '' }}
                {...(props.uiServices === undefined ? {} : { services: props.uiServices })}
              />
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
