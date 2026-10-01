import { Button } from 'antd';
import {
  AgentConversationSettings,
  type ExternalAgentPort,
} from '@/features/external-agent/index.js';
import { X } from '@phosphor-icons/react';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { SecurityPort } from '@/features/security/model/index.js';
import { SecurityCenter } from '@/features/security/index.js';
import { AppModal } from '../../shared/ui/AppOverlay.js';

import { ArchivedTasksPane } from '@/features/archived/index.js';
import type { ArchivedPort } from '@/features/archived/model/index.js';
import type { ReplaySessionRef } from '@/features/diagnostics/index.js';
import { DiagnosticsCenter, ProfileCenter } from '@/features/diagnostics/index.js';
import type { RunRecord } from '@/features/diagnostics/model/index.js';
import { type DoctorReport, type StatsOverview } from '@/features/diagnostics/model/index.js';
import { MemoryCenter } from '@/features/memory/index.js';
import { ChannelAssistants } from '@/features/connectors/index.js';
import type { ConnectorPort } from '@/features/connectors/model/index.js';
import type { AssistantProfile } from '@/features/connectors/index.js';
import { type MemoryPort } from '@/features/memory/model/index.js';
import { ModelCenter } from '@/features/models/index.js';
import type { ModelPurposeOption } from '@/features/models/model/model-purpose-options.js';
import { DesktopPet } from '@/features/conversation/index.js';
import {
  AppShortcutSettings,
  GeneralCenter,
  PetCenter,
  ThemeCenter,
} from '@/features/preferences/index.js';
import type {
  ComposerSendShortcut,
  InstalledDesktopPet,
} from '@/features/preferences/model/index.js';
import { DEFAULT_APP_SHORTCUTS, type AppShortcuts } from '@/features/preferences/model/index.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { type Appearance } from '@/shared/theme/appearance-types.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import type { RunDetail, SessionReplay } from '@topos/core/observability';
import { NATIVE_SKIN, type SkinManifest } from '../../shared/theme/skin.js';
import nav from '../shell/nav-item.module.css';
import styles from '@/app/composition/app-settings.module.css';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import {
  PANE_DESCRIPTIONS,
  PANE_TITLES,
  settingsNavOf,
  type SettingsPane,
} from '@/app/composition/settings-nav.js';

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
  onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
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
  readonly externalAgents?: ExternalAgentPort | undefined;
  readonly assistants?: ConnectorPort | undefined;
  readonly onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  readonly archived?: ArchivedPort | undefined;
  readonly onSaveName?: ((displayName: string) => void) | undefined;
  readonly onLoadStats?: (() => Promise<StatsOverview>) | undefined;
  readonly onCheckDoctor?: (() => Promise<DoctorReport>) | undefined;
  readonly onInspectRun?:
    ((query: { sessionId: string; runId: string }) => Promise<RunDetail>) | undefined;
  readonly memory?: MemoryPort | undefined;
  readonly security?: SecurityPort | undefined;
  readonly desktopPetEnabled?: boolean | undefined;
}): readonly SettingsPane[] {
  return [
    ...(props.externalAgents ? (['agent-conversation'] as const) : []),
    ...(props.assistants?.assistants === undefined ? [] : (['assistants'] as const)),
    ...(props.onSaveName === undefined ? [] : (['user'] as const)),
    'appearance',
    ...(props.desktopPetEnabled === false ? [] : (['pet'] as const)),
    'shortcuts',
    'model',
    ...(props.onLoadStats === undefined ? [] : (['profile'] as const)),
    /*
     * **不给端口就不摆这一格**（与本文件其余几格同一条）：摆一个永远转圈的列表，
     * 比没有那一格糟得多。归档页的入口只有这里，见
     * `openspec/changes/topos-archived-tasks/design.md` 的 v2 裁决。
     */
    ...(props.archived === undefined ? [] : (['archived'] as const)),
    ...(props.memory === undefined ? [] : (['memory'] as const)),
    ...(props.security === undefined ? [] : (['security'] as const)),
    ...(props.onCheckDoctor === undefined || props.onInspectRun === undefined
      ? []
      : (['diagnostics'] as const)),
  ];
}

/**
 * 左侧那一列。**分组与顺序都从 `SETTINGS_NAV` 来**，这里一条都不自己排。
 *
 * 每一格身上带着自己那一组的键（`data-settings-pane-group`）：没有它，"这一格归在
 * 哪一组"这件事在结构上说不出来，只能去比组标题的文案——而文案改一个字就该照旧通过。
 */
function SettingsNav(props: {
  readonly panes: readonly SettingsPane[];
  readonly current: SettingsPane;
  readonly onPick: (pane: SettingsPane) => void;
}) {
  return (
    <>
      {settingsNavOf(props.panes).map((group) => (
        <Fragment key={group.id}>
          <div className={styles.navGroup} data-settings-group={group.id}>
            {group.title}
          </div>
          {group.panes.map((item) => (
            <Button
              key={item}
              type="text"
              block
              className={nav.item ?? ''}
              data-settings-pane={item}
              data-settings-pane-group={group.id}
              data-active={String(props.current === item)}
              onClick={() => {
                props.onPick(item);
              }}
            >
              <span className={styles.navItem}>
                <strong>{PANE_TITLES[item]}</strong>
              </span>
            </Button>
          ))}
        </Fragment>
      ))}
    </>
  );
}

/**
 * 外观那几格的缺省兜底。**抽成函数而不是在 JSX 里逐个 `??`**：那六个空值合并
 * 每一个都算一条分支，六条一加，`AppSettings` 的圈复杂度就顶破上限（实测 32 > 30）。
 *
 * 兜底本身是必要的：这几格在 `AppState` 上是必填的，但这个组件在用例里会被单独渲染、
 * 只喂它关心的那几格。
 */
function appearanceFallbacks(props: {
  font?: Appearance['font'];
  typeSize?: Appearance['typeSize'];
  monoFont?: Appearance['monoFont'];
  codeSize?: Appearance['codeSize'];
  motion?: Appearance['motion'];
  fontSmoothing?: Appearance['fontSmoothing'];
}): Omit<Appearance, 'skin'> {
  return {
    font: props.font ?? DEFAULT_APPEARANCE.font,
    typeSize: props.typeSize ?? DEFAULT_APPEARANCE.typeSize,
    monoFont: props.monoFont ?? DEFAULT_APPEARANCE.monoFont,
    codeSize: props.codeSize ?? DEFAULT_APPEARANCE.codeSize,
    motion: props.motion ?? DEFAULT_APPEARANCE.motion,
    fontSmoothing: props.fontSmoothing ?? DEFAULT_APPEARANCE.fontSmoothing,
  };
}

function petPane(
  visible: boolean | undefined,
  selectedPetId: string | undefined,
  petScale: number | undefined,
  petIndependent: boolean | undefined,
  pets: readonly InstalledDesktopPet[] | undefined,
  onSavePetIndependent: ((enabled: boolean) => Promise<void>) | undefined,
  dispatch: (action: AppAction) => void,
) {
  return (
    <PetCenter
      visible={visible ?? true}
      selectedPetId={selectedPetId ?? 'mai-senpai'}
      scale={petScale ?? 1}
      independent={petIndependent ?? false}
      pets={pets ?? []}
      renderPreview={(pet) => <DesktopPet phase="idle" preview pet={pet} scale={1} />}
      {...(onSavePetIndependent === undefined ? {} : { onSaveIndependent: onSavePetIndependent })}
      dispatch={dispatch}
    />
  );
}

export function AppSettings(props: {
  externalAgents?: ExternalAgentPort | undefined;
  initialPane?: 'assistants' | 'appearance' | 'pet' | 'model';
  assistants?: ConnectorPort | undefined;
  onOpenAssistant?: ((assistant: AssistantProfile) => void) | undefined;
  scheme: AppState['scheme'];
  font?: Appearance['font'];
  typeSize?: Appearance['typeSize'];
  monoFont?: Appearance['monoFont'];
  codeSize?: Appearance['codeSize'];
  motion?: Appearance['motion'];
  fontSmoothing?: Appearance['fontSmoothing'];
  petVisible?: boolean;
  /** 桌宠插件停用时不贡献设置入口或面板。 */
  desktopPetEnabled?: boolean;
  selectedPetId?: string;
  petScale?: number;
  petIndependent?: boolean;
  onSavePetIndependent?: ((enabled: boolean) => Promise<void>) | undefined;
  pets?: readonly InstalledDesktopPet[];
  skin?: SkinManifest;
  skins?: readonly SkinManifest[];
  dispatch: (action: AppAction) => void;
  appShortcuts?: AppShortcuts;
  onSaveAppShortcuts?: ((shortcuts: AppShortcuts) => void) | undefined;
  composerSendShortcut?: ComposerSendShortcut;
  onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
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
  onSaveName?: ((displayName: string) => void) | undefined;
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
  diagnosticsExtensions?: ReactNode;
  /** 长期记忆的读取与编辑口子。不给即不摆一个无法读取内容的空页。 */
  memory?: MemoryPort | undefined;
  /** 已归档任务那一格。**不给即不摆那一格**（`availablePanes`）。 */
  archived?: ArchivedPort | undefined;
  /** 归档页要它把工作区标识画成名字，也要它知道"当前工作区"是哪一个。 */
  workspaces?: readonly ListedWorkspace[] | undefined;
  workspaceId?: string | undefined;
  /** 审批治理端口。不给即不摆安全中心。 */
  security?: SecurityPort | undefined;
  /** 当前运行沙箱，用于在安全概览中明确展示实际边界。 */
  sandboxMode?: AppState['sandboxMode'] | undefined;
}) {
  const models = props.models ?? [];
  const [pane, setPane] = useState<SettingsPane>(
    () =>
      (props.initialPane === 'pet' && props.desktopPetEnabled === false
        ? 'appearance'
        : props.initialPane) ??
      (props.assistants?.assistants === undefined ? 'appearance' : 'assistants'),
  );
  /*
   * **摆得出来的那几格**。少了这张表，导航按钮与右侧内容各判各的可用性，
   * 而判歪的那一次形态是：按钮在、点进去一片空白。
   */
  const panes = availablePanes(props);
  useEffect(() => {
    if (props.desktopPetEnabled === false && pane === 'pet') {
      setPane('appearance');
    }
  }, [pane, props.desktopPetEnabled]);
  return (
    <AppModal
      open
      footer={null}
      closable={false}
      width={1120}
      centered
      /*
       * **Esc 关得掉。** 此前没有 `onCancel`，于是 antd 的键盘通道整条是死的：
       * 关闭这一屏的唯一出口是右上角那枚按钮，而它随弹窗一起居中——窗口被拖出屏幕
       * 之后那枚按钮就在可视区之外，用户既拖不动窗口、也够不着关闭。键盘不受窗口
       * 位置影响，它是这种处境下唯一一条一定还在的出路。
       */
      onCancel={() => {
        props.dispatch({ type: 'close-settings' });
      }}
      /*
       * **点弹窗外面不关闭。**
       *
       * `maskClosable` 缺省是 `true`（`@rc-component/dialog`），而它走的是与 Esc
       * 同一个 `onCancel`——补上 `onCancel` 等于同时打开了两条通道，其中一条从没被
       * 裁决过。这一屏本来就显式选了 `closable={false}`，那个选择说的正是"不要被随手
       * 关掉"。
       *
       * 更具体的冲突在下一行：`wrapProps` 把**同一个元素**标成了窗口拖拽区。同一块
       * 空白同时承担两个语义相反的手势——按住拖窗口、点一下关设置——用户按住稍一
       * 抖动就把设置关了，而他以为自己在挪窗口。
       */
      maskClosable={false}
      /*
       * **弹窗外的空白处要能拖动窗口。**
       *
       * `wrapProps` 落在铺满整个窗口的那一层（`.ant-modal-wrap`）上。这一屏打开时它
       * 盖住工作栏，而工作栏正是平时唯一的拖拽区——于是窗口一旦被拖出屏幕，用户
       * 既移不回来也看不全。下面 `.navDrag` 上那一处拖拽区解决不了这件事：它在弹窗
       * 内部，弹窗跟着窗口一起出屏，够不着的东西不构成出路。
       *
       * `data-tauri-drag-region` **只对命中的那个元素本身生效**（论证见
       * `Onboarding.tsx`），所以弹窗里的按钮与输入框照常可点。
       */
      wrapProps={{ 'data-tauri-drag-region': true }}
      classNames={{ container: styles.shell ?? '' }}
      styles={{ container: { padding: 0, overflow: 'hidden' } }}
    >
      {/*
       * 弹窗内也保留一处拖拽区：窗口只剩弹窗那一块可见时，外面那层够不着。
       * 两处各管一种处境，不是重复。
       */}
      <div data-overlay="settings" className={styles.overlay}>
        <aside className={styles.nav}>
          {/*
           * 这一条**不写字，只为拖拽而存在**（`.navDrag` 那段注释写着为什么不能整条
           * 删掉）。从前它是一行「设置」——弹窗自己已经叫「设置」，左栏第一行再写一遍
           * 是同一个词说两遍；而且它与下面那些组标题长得一模一样，读者会把它当成一个组
           * 的名字，然后发现它下面直接跟着另一个组标题。
           */}
          <div className={styles.navDrag} data-tauri-drag-region />
          <SettingsNav panes={panes} current={pane} onPick={setPane} />
        </aside>
        <section className={styles.body}>
          {/*
           * 标题与关闭按钮**在滚动区外面**。此前它们和正文同住一块 `overflow-y: auto`
           * 里，于是内容一长，用户往下滚就再也够不着那枚关闭按钮了。
           */}
          <header className={styles.header} data-settings-header="true">
            <div className={styles.headerCopy}>
              <strong>{PANE_TITLES[pane]}</strong>
              <span>{PANE_DESCRIPTIONS[pane]}</span>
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
            {pane === 'agent-conversation' && props.externalAgents ? (
              <AgentConversationSettings port={props.externalAgents} />
            ) : null}
            {assistantPane(pane, props, models)}
            {pane === 'appearance' ? (
              <ThemeCenter
                scheme={props.scheme}
                {...appearanceFallbacks(props)}
                skin={props.skin ?? NATIVE_SKIN}
                skins={props.skins ?? []}
                dispatch={props.dispatch}
              />
            ) : null}
            {pane === 'pet' && props.desktopPetEnabled !== false
              ? petPane(
                  props.petVisible,
                  props.selectedPetId,
                  props.petScale,
                  props.petIndependent,
                  props.pets,
                  props.onSavePetIndependent,
                  props.dispatch,
                )
              : null}
            {pane === 'model' ? (
              <ModelCenter
                models={models}
                channels={props.modelChannels ?? []}
                {...(props.currentModelId === undefined
                  ? {}
                  : { currentModelId: props.currentModelId })}
                {...(props.onModelAction === undefined
                  ? {}
                  : { onModelAction: props.onModelAction })}
                purposeOptions={props.modelPurposeOptions}
              />
            ) : null}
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
                onInspect={props.onInspectRun}
                failedRuns={props.failedRuns ?? []}
                sessions={props.replaySessions ?? []}
                onReplay={props.onReplaySession}
                extensions={props.diagnosticsExtensions}
              />
            ) : null}
            {archivedPane(pane, props)}
            {governancePane(pane, props)}
          </div>
        </section>
      </div>
    </AppModal>
  );
}

function assistantPane(
  pane: SettingsPane,
  props: Pick<Parameters<typeof AppSettings>[0], 'assistants' | 'dispatch' | 'onOpenAssistant'>,
  models: readonly ListedModel[],
) {
  if (
    pane !== 'assistants' ||
    props.assistants?.assistants === undefined ||
    props.onOpenAssistant === undefined
  ) {
    return null;
  }
  return (
    <ChannelAssistants
      port={props.assistants}
      models={models}
      entering
      sessionId=""
      onOpen={props.onOpenAssistant}
      onWorkspaces={() => {
        props.dispatch({ type: 'close-settings' });
        props.dispatch({ type: 'route', route: 'launchpad' });
      }}
    />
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
  props: Pick<
    Parameters<typeof AppSettings>[0],
    'memory' | 'security' | 'sandboxMode' | 'dispatch'
  >,
) {
  if (pane === 'memory' && props.memory !== undefined) {
    return <MemoryCenter port={props.memory} />;
  }
  if (pane !== 'security') {
    return null;
  }
  return props.security === undefined ? null : (
    <SecurityCenter
      port={props.security}
      sandboxMode={props.sandboxMode ?? 'workspace-write'}
      onOpenPlugins={() => {
        props.dispatch({ type: 'close-settings' });
        props.dispatch({ type: 'route', route: 'connectors' });
      }}
    />
  );
}
