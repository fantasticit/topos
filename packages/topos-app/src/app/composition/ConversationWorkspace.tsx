import { ManagementArea } from './ManagementArea.js';
import { useReadyConversation } from './use-ready-conversation.js';
import { inspectorKindOf } from './inspector-visibility.js';
import { personaIdentityOf } from './session-persona.js';
import { ConversationHeaderAddons } from './ConversationHeaderAddons.js';
import { SessionIdentityContext, MessageReplyContext } from '@/features/conversation/index.js';
import {
  ConversationHeaderProvider,
  AttachmentPreviewContext,
  type AttachmentPreviewPort,
  RequestInteractionProvider,
  useTranscriptPreviewResize,
  ScrollToLatest,
  TranscriptPane,
  ThumbnailSourceProvider,
  type ThumbnailSource,
  type DockPluginInfo,
  DerivedSessionLogProvider,
  LiveInstanceProvider,
  PluginPresenceProvider,
  revealPluginCard,
} from '@/features/conversation/index.js';
import { headRequest, type RequestAnswer } from '@/features/conversation/model/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { Launchpad } from '@/app/composition/Launchpad.js';
import type { AppState } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import type { MainRoute } from '@/app/routing/nav.js';
import { useBackgroundProcesses } from '@/features/conversation/application/index.js';
import type {
  ConversationService,
  DerivedSessionLogPort,
} from '@/features/conversation/model/index.js';
import { transcriptFilesOf, type TranscriptState } from '@/features/conversation/model/index.js';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import type { FileEntry } from '@/features/file-sources/index.js';
import type { ConversationFilePorts } from '@/app/composition/use-conversation-files.js';
import { cx } from '@/shared/lib/cx.js';
import styles from '@/shared/ui/layout.module.css';
import { Fragment, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useStableCallback } from '@/shared/lib/use-stable-callback.js';
import { useLatched } from '@/shared/lib/use-latched.js';
import type { useWorkspaceNavigation } from './use-workspace-navigation.js';
import { lastUserSignal } from '@/features/conversation/model/index.js';
import type { QueuedItem } from '@/platform/host/contracts/queued-item.js';
import type {
  WorkspaceBrowserPort,
  WorkspaceFileOpenRequest,
} from '@/features/workspaces/model/index.js';
import { ConversationInspector, useConversationInspector } from './ConversationInspector.js';
import {
  LocalReferenceProvider,
  type LocalReferenceResolver,
} from '@/shared/ui/LocalReferenceProvider.js';
import type { InspectorSectionsInput } from './InspectorSections.js';
import { RetainedConversationOverlays } from './ConversationOverlays.js';
import type { AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogRow, PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { WorkbarOverlayAction } from '@/app/shell/AppWorkbar.js';
import { useLiveInstancePortOf } from './use-live-instance-port.js';
import { useInspectorOverlayFocus } from './use-inspector-overlay-focus.js';
import { useConversationLayout } from './use-conversation-layout.js';

const NO_OWNERS: ReadonlySet<string> = new Set();

const disabledOwnersOf = (props: Pick<ConversationWorkspaceProps, 'overlays'>) =>
  props.overlays?.activity?.disabledOwners ?? NO_OWNERS;

function activityPluginsOf(props: Pick<ConversationWorkspaceProps, 'overlays'>): {
  activityPlugins?: DockPluginInfo;
} {
  const plugins = props.overlays?.activity?.plugins;
  return plugins === undefined ? {} : { activityPlugins: plugins };
}

export interface ConversationWorkspaceProps {
  onReply?: ((text: string) => void) | undefined;
  onAnswer?: ((answer: RequestAnswer) => Promise<boolean>) | undefined;
  sendShortcut?: ComposerSendShortcut | undefined;
  readonly conversationReady?: boolean | undefined;
  composerPlacement: 'launchpad' | 'transcript' | 'hidden';
  userName: string;
  current: AppState['sessions'][number] | undefined;
  transcript: TranscriptState;
  historicalDurations?: readonly (number | undefined)[] | undefined;
  historicalStatuses?: readonly (string | undefined)[] | undefined;
  historicalFinishedAts?: readonly (number | undefined)[] | undefined;
  historicalRunIds?: readonly (string | undefined)[] | undefined;
  /** 本会话产出的文件（通用文件来源，U15）。 */
  files: readonly FileEntry[];
  /** 来源按上限没有回的件数。转录顶上那句降级交代靠它。 */
  filesOmitted: number;
  /** 打开 / 定位文件的口子，一律按 owner 路由。 */
  fileActions: Pick<
    ConversationFilePorts,
    'canReveal' | 'reveal' | 'readOriginal' | 'canDownloadOriginal'
  >;
  /**
   * 会话那一族的宿主口子。这里只用它取后台进程那一节的内容与「停止」。
   * **没连上时是 `undefined`**，那一节因此整个不存在——接不上的结果是明确的少一块，
   * 不是一个点了没反应的按钮（`preview.seam` 那条样板）。
   */
  conversationService?: ConversationService | undefined;
  /** 卡片上执行记录入口的回读端口（U11）。没连上后台服务、或没有当前会话时不给。 */
  derivedSessionLog?: DerivedSessionLogPort | undefined;
  summon?: SummonPort | undefined;
  actions?: HostActions | undefined;
  readonly route: MainRoute;
  readonly routeLayout?: PluginCatalogSurface['layout'] | undefined;
  readonly catalogPage?: boolean | undefined;
  readonly sessionId: string | null;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  readonly management: ReactNode;
  readonly header: (controls: {
    readonly inspectorOpen: boolean;
    readonly onToggleInspector: () => void;
    readonly overlayActions: readonly WorkbarOverlayAction[];
  }) => ReactNode;
  readonly workspaceFiles?:
    | {
        browser: WorkspaceBrowserPort | undefined;
        workspaceId: string;
        onClose: () => void;
        onRevealWorkspace?: (() => void) | undefined;
        request?: WorkspaceFileOpenRequest | undefined;
      }
    | undefined;
  readonly composer: ReactNode;
  readonly overlays?:
    | {
        readonly appearance?: AppearancePlatformPort | undefined;
        readonly bridge?: HostBridge | undefined;
        readonly surfaces: readonly PluginCatalogSurface[];
        /** 全目录：保留层按包摘要判身份。 */
        readonly catalog?: readonly PluginCatalogRow[] | undefined;
        readonly inspector?: Omit<InspectorSectionsInput, 'bridge' | 'conversation'> | undefined;
        /** 实时卡实例的界面（design §23.22）。 */
        readonly transcriptCards?:
          | {
              readonly surfaces: readonly PluginCatalogSurface[];
              readonly onManagePlugins?: (() => void) | undefined;
            }
          | undefined;
        /** 插件转录卡与活动面板的处境：依赖图、停用态与插件名（design §23.9）。 */
        readonly activity?:
          | { readonly plugins: DockPluginInfo; readonly disabledOwners: ReadonlySet<string> }
          | undefined;
      }
    | undefined;
  readonly error: ReactNode;
  /** 「在……中查看」：打开文件来源所属插件的界面；不给即不摆这个入口。 */
  readonly onOpenLibrary?: (() => void) | undefined;
  readonly onOpenWorkspaceFiles: () => void;
  /**
   * 正文里的本地路径怎么判、怎么开（design.md D2，topos-workspace-file-links）。只包住转录：
   * 右栏里预览的 Markdown 文件、插件界面里的正文不在工作区根目录的语境里，照旧降级为文字。
   */
  readonly localReferences?: LocalReferenceResolver | undefined;
  readonly attachmentPreview?: AttachmentPreviewPort;
  /**
   * 取一件产物的内容。**内嵌文件卡就地展开靠它**（`InlineFilePreview.tsx`）——
   * 不给就退回老形态：点一下把预览栏拉出来。
   */
  readonly onRetrieve?:
    ((id: string) => Promise<{ mediaType: string; bytes: string } | undefined>) | undefined;
  /**
   * 取一件产物的缩略图。**不给即转录里的图片产物退回内嵌文件行**——那是明确的降级。
   */
  readonly onThumbnail?: ThumbnailSource | undefined;
  /**
   * 这条会话此刻排着的那几句话。**只用来判断"用户刚把话交出去"**（`lastUserSignal`）——
   * 队列本身画在输入框那一条，不归这一层管。
   */
  readonly queuedItems?: readonly QueuedItem[] | undefined;
  /** 接在转录末尾的一块（等着并入本轮的插话，U08）。 */
  readonly transcriptFooter?: ReactNode;
  readonly view: Pick<
    ReturnType<typeof useWorkspaceNavigation>,
    | 'visiblePreview'
    | 'visiblePending'
    | 'visiblePage'
    | 'dismissPagePreview'
    | 'pane'
    | 'setPane'
    | 'openTranscriptArtifact'
    | 'openFileEntry'
    | 'setTranscriptPreview'
  > &
    Partial<Pick<ReturnType<typeof useWorkspaceNavigation>, 'setTranscriptNavigator'>>;
  /**
   * 把一个地址交给系统浏览器。
   *
   * **不给不等于不摆那个按钮**：不给时那一格自己去问平台还有没有这条路
   * （`PagePreviewPane` 里那段）。这一格留着是为了让用例把它换掉。
   */
  readonly onOpenExternally?: ((url: string) => void) | undefined;
}

function useConversationOverlays(props: ConversationWorkspaceProps) {
  const [selection, setSelection] = useState<{
    readonly sessionId: string;
    readonly surfaceId: string;
  } | null>(null);
  const openId = selection?.sessionId === props.sessionId ? selection.surfaceId : null;
  const surface = props.overlays?.surfaces.find((item) => item.id === openId);
  const actions = useMemo(() => {
    const sessionId = props.sessionId;
    if (sessionId === null) {
      return [];
    }
    return (
      props.overlays?.surfaces.map((item) => ({
        id: item.id,
        title: item.title,
        icon: item.icon,
        conversationMenu: item.conversationMenu,
        statusReason: props.overlays?.catalog?.find((one) => one.id === item.pluginId)?.reason,
        description: props.overlays?.catalog?.find((one) => one.id === item.pluginId)?.capability
          .description,
        open: item.id === surface?.id,
        onToggle: () =>
          setSelection((current) =>
            current?.sessionId === sessionId && current.surfaceId === item.id
              ? null
              : { sessionId, surfaceId: item.id },
          ),
      })) ?? []
    );
  }, [props.overlays?.surfaces, props.overlays?.catalog, props.sessionId, surface?.id]);
  const onClose = useCallback(() => setSelection(null), []);
  return { actions, surface, onClose };
}

/** 观察面弹窗的保留层：在会话键与对话页分支之外挂载，切会话、离开对话页都不卸载。 */
function retainedOverlaysOf(
  props: ConversationWorkspaceProps,
  overlays: ReturnType<typeof useConversationOverlays>,
) {
  const conversation =
    props.sessionId === null
      ? undefined
      : {
          sessionId: props.sessionId,
          title: props.current?.preview ?? '',
          pulse: props.transcript.lastSeq,
        };
  return (
    <RetainedConversationOverlays
      appearance={props.overlays?.appearance}
      bridge={props.overlays?.bridge}
      surfaces={props.overlays?.surfaces ?? []}
      catalog={props.overlays?.catalog}
      conversation={conversation}
      workspaceId={props.workspace?.id}
      workspace={props.workspace}
      onCompose={props.onReply}
      onOpenConversationById={props.overlays?.inspector?.openConversation}
      open={props.route === 'transcript' ? overlays.surface : undefined}
      onClose={overlays.onClose}
    />
  );
}

function inspectorIsVisible(route: MainRoute, visible: boolean): boolean {
  return route === 'transcript' && visible;
}

/** 检视分区要的三样：目录分区、宿主桥与当前会话；不给目录即不挂任何插件分区。 */
/** 召唤目录（会话内插件界面经 `catalog.read` 的 `summons` 读这一份）。 */
function summonCardsOf(summon: SummonPort | undefined): readonly unknown[] {
  return summon === undefined ? [] : [...summon.experts, ...summon.groups];
}

/** 会话内插件界面看到的当前会话：标识、标题、脉冲与这段对话带着谁。 */
function conversationOfProps(
  props: Pick<ConversationWorkspaceProps, 'sessionId' | 'current' | 'transcript' | 'summon'>,
) {
  const summoned = props.summon?.summoned;
  return {
    sessionId: props.sessionId ?? '',
    title: props.current?.preview ?? '',
    pulse: props.transcript.lastSeq,
    ...(summoned === null || summoned === undefined
      ? {}
      : { summon: { provider: summoned.provider, id: summoned.id } }),
  };
}

function inspectorSectionsOf(
  props: Pick<
    ConversationWorkspaceProps,
    'overlays' | 'sessionId' | 'current' | 'transcript' | 'summon' | 'workspace'
  >,
): InspectorSectionsInput | undefined {
  const inspector = props.overlays?.inspector;
  return inspector === undefined
    ? undefined
    : {
        ...inspector,
        bridge: props.overlays?.bridge,
        appearance: props.overlays?.appearance,
        summons: summonCardsOf(props.summon),
        onReveal: revealPluginCard,
        conversation: conversationOfProps(props),
        workspace: props.workspace,
      };
}

/** 实时卡实例端口要的四样（design §23.22）：宿主桥、目录里的卡片界面、当前会话与「管理插件」。 */
function liveInstanceInputOf(
  props: Pick<
    ConversationWorkspaceProps,
    'overlays' | 'sessionId' | 'current' | 'transcript' | 'summon'
  >,
): Parameters<typeof useLiveInstancePortOf>[0] {
  const cards = props.overlays?.transcriptCards;
  return {
    bridge: props.overlays?.bridge,
    surfaces: cards?.surfaces,
    appearance: props.overlays?.appearance,
    summons: summonCardsOf(props.summon),
    conversation: conversationOfProps(props),
    onManagePlugins: cards?.onManagePlugins,
  };
}

/**
 * 回放补行要的这条会话的文件：资料库那张表的形状停在这一层，转录只认通用文件记录
 * （硬切 C3b）。按「表 + 会话」记一次：表里是会话查询那一份，线性扫一遍。
 */
function useTranscriptFiles(files: readonly FileEntry[], sessionId: string | undefined) {
  return useMemo(() => transcriptFilesOf(files, sessionId ?? null), [files, sessionId]);
}

export function ConversationWorkspace(input: ConversationWorkspaceProps) {
  const { visible, pending } = useReadyConversation(input);
  return (
    <div
      style={{ display: 'contents' }}
      inert={pending}
      aria-busy={pending}
      data-conversation-switch-pending={pending}
    >
      <ConversationWorkspaceView {...visible} />
    </div>
  );
}

function ConversationWorkspaceView(props: ConversationWorkspaceProps) {
  return (
    <SessionIdentityContext.Provider value={personaIdentityOf(props.current?.presentation)}>
      <MessageReplyContext.Provider value={props.onReply}>
        <AttachmentPreviewContext.Provider value={props.attachmentPreview}>
          <ConversationHeaderProvider compact={inspectorKindOf(props.current) === 'identity'}>
            <ConversationWorkspaceContent {...props} />
          </ConversationHeaderProvider>
        </AttachmentPreviewContext.Provider>
      </MessageReplyContext.Provider>
    </SessionIdentityContext.Provider>
  );
}

function ConversationWorkspaceContent(props: ConversationWorkspaceProps) {
  const { view } = props;
  /*
   * 用户自己刚把一句话交出去就带他回到底部。**队列那一档必须算进来**：本轮还在跑时
   * 发送不产生转录行，而那正是这件事最常发生的时刻（`lastUserSignal` 的注释）。
   */
  const userSignal = lastUserSignal(props.transcript.rows, props.queuedItems ?? []);
  /*
   * **后台进程那一节的取数**。放在这里而不是面板里，是因为面板是纯派生的
   * （`active-dock.ts` 的纪律①：不新起 store、不另订阅一遍帧），而这一块要问宿主。
   *
   * `transcript.lastSeq` 当脉冲：一条后台进程只可能由一次工具调用起起来，而那必然
   * 产生帧；进程**退出**不产生任何帧，那一半由 hook 自己的轮询兜住（见它的文件头）。
   */
  const background = useBackgroundProcesses(
    props.conversationService,
    props.sessionId,
    props.transcript.lastSeq,
  );
  const { visiblePreview } = view;
  const transcriptFiles = useTranscriptFiles(props.files, props.current?.sessionId);
  /*
   * 交给转录的事件回调在这里钉住身份：转录是 `memo` 过、按身份比较入参的，而这几样在
   * 上游每次渲染都现造。稳定身份避免无关帧重画整份转录，同时转发到最新实现，免得事件
   * 回调停在旧会话或旧工作区的闭包上。
   */
  const openTranscriptArtifact = useStableCallback(view.openTranscriptArtifact);
  const openLibrary = useStableCallback(() => props.onOpenLibrary?.());
  const closeTranscriptPreview = useStableCallback(() => view.setTranscriptPreview(null));
  const monitorOpen = props.route === 'transcript';
  const liveInstances = useLiveInstancePortOf(liveInstanceInputOf(props));
  const sections = inspectorSectionsOf(props);
  const inspector = useConversationInspector({
    kind: inspectorKindOf(props.current),
    sessionId: props.sessionId,
    workspaceFiles: props.workspaceFiles,
    view: props.view,
    onOpenWorkspaceFiles: props.onOpenWorkspaceFiles,
    catalog: props.overlays?.catalog,
  });
  const overlays = useConversationOverlays(props);
  const layout = useConversationLayout(props, inspector);
  const baseHeader = props.header({
    inspectorOpen: inspector.visible,
    onToggleInspector: inspector.toggle,
    overlayActions: layout.actions,
  });
  const header = (
    <>
      {baseHeader}
      <ConversationHeaderAddons actions={overlays.actions} />
    </>
  );
  const inspectorVisible = inspectorIsVisible(props.route, inspector.visible);
  // 检视列第一次打开之后常驻（关右栏、离开对话页只隐藏），插件分区因此不随开合重载。
  const inspectorMounted = useLatched(inspectorVisible);
  const sessionKey = props.sessionId ?? '';
  /**
   * 有没有第二列可分。**算一次、两处都用它**（栅格排几轨、摆不摆那根条）——
   * 两处各写一遍同一个表达式，就是"判据有两份"那个毛病的下一次发作。
   */
  const resizable = inspectorVisible && !inspector.compact;
  /** 窄屏覆盖层盖满对话列时，被盖住的那一列摘出键盘与读屏序列；宽屏不摘。 */
  const overlay = useInspectorOverlayFocus(inspectorVisible, inspector.compact);
  const resize = useTranscriptPreviewResize(layout.resetKey, layout.saveRatio);
  const head = headRequest(props.current?.pendingRequests ?? []);
  const pending = props.route === 'transcript' ? head : undefined;
  const launchpad = props.composerPlacement === 'launchpad';
  return (
    <main className={styles.main} data-main={props.route} data-session-id={props.sessionId ?? ''}>
      {/*
       * 头部与输入坞保持挂载；仅转录按会话键隔离局部状态。检视列继续多实例保留。
       */}
      <RequestInteractionProvider
        pending={props.onAnswer === undefined ? undefined : pending}
        onAnswer={props.onAnswer ?? (async () => false)}
        sendShortcut={props.sendShortcut}
      >
        <Fragment key="header">{monitorOpen ? null : header}</Fragment>
        {launchpad ? (
          <div
            key={`launchpad:${sessionKey}`}
            className={cx(styles.body, styles.bodyCentered)}
            data-scroll-pane="true"
          >
            <div className={styles.launchpadAxis} data-launchpad-axis="true">
              <Launchpad userName={props.userName} />
              {props.error}
              {props.composer}
            </div>
          </div>
        ) : null}
        {/*
         * 工作区这一格在起始页下同样挂着（隐藏），只是不画对话列：检视列住在它里面，新建对话、
         * 切工作区（都会回到起始页）时插件分区因此不随之卸载（A 类保留）。
         */}
        <div
          ref={resize.contentRef}
          className={styles.workArea}
          hidden={props.composerPlacement !== 'transcript'}
          data-work-area="true"
          data-transcript-preview-open={String(inspectorVisible && inspector.previewOpen)}
          data-inspector-open={String(inspectorVisible)}
          /*
           * **轨道数与「摆不摆这根条」读同一个值。** 各判一次的下场是边界那一像素上
           * 两边不一致：媒体查询读的是小数视口宽度、`innerWidth` 是整数，760.5px 时
           * CSS 仍排三轨而 React 已经不摆条了，预览列会被自动放进那条 8px 轨里——
           * 整块预览压成八个像素宽。
           */
          data-transcript-preview-resizable={String(resizable)}
          {...overlay.workArea}
          style={{ ...layout.style, ...resize.style }}
        >
          <div
            className={styles.conversationColumn}
            data-conversation-column="true"
            {...overlay.column}
          >
            {launchpad ? null : (
              <Fragment key="conversation">
                {monitorOpen ? header : null}
                <div className={styles.stage} data-scroll-stage="true">
                  <div
                    className={cx(
                      styles.body,
                      props.route === 'transcript' ? styles.bodyTranscript : undefined,
                      props.routeLayout === 'workspace' ? styles.bodyWorkbench : undefined,
                    )}
                    {...(props.route === 'transcript' ? {} : { 'data-scroll-pane': 'true' })}
                    ref={props.route === 'transcript' ? undefined : view.setPane}
                  >
                    {props.route === 'transcript' ? (
                      /*
                       * **缩略图的提供方在这里接上。**
                       *
                       * 与 `preview.seam` 同一条纪律：定义在下游、提供方由装配点传、
                       * 缺省一个都不接，不接的结果是图片产物退回内嵌文件行——那是明确的
                       * 降级，不是错误。中间那几层是管道，对缩略图这件事一无所知，
                       * 所以走上下文而不是再加一格 prop。
                       */
                      <ThumbnailSourceProvider source={props.onThumbnail}>
                        <LocalReferenceProvider resolver={props.localReferences}>
                          <PluginPresenceProvider disabledOwners={disabledOwnersOf(props)}>
                            <DerivedSessionLogProvider port={props.derivedSessionLog}>
                              <LiveInstanceProvider port={liveInstances}>
                                <TranscriptPane
                                  key={props.current?.sessionId ?? 'empty-transcript'}
                                  transcript={props.transcript}
                                  {...(props.historicalDurations === undefined
                                    ? {}
                                    : { historicalDurations: props.historicalDurations })}
                                  {...(props.historicalStatuses === undefined
                                    ? {}
                                    : { historicalStatuses: props.historicalStatuses })}
                                  {...(props.historicalFinishedAts === undefined
                                    ? {}
                                    : { historicalFinishedAts: props.historicalFinishedAts })}
                                  {...(props.historicalRunIds === undefined
                                    ? {}
                                    : { historicalRunIds: props.historicalRunIds })}
                                  session={props.current}
                                  files={transcriptFiles}
                                  filesOmitted={props.filesOmitted}
                                  scrollPaneRef={view.setPane}
                                  onNavigator={view.setTranscriptNavigator}
                                  {...(props.onOpenLibrary === undefined
                                    ? {}
                                    : { onOpenLibrary: openLibrary })}
                                  onOpenFile={openTranscriptArtifact}
                                  {...(visiblePreview === null
                                    ? {}
                                    : { sidePreviewId: visiblePreview.id })}
                                  onCloseSidePreview={closeTranscriptPreview}
                                  footer={props.transcriptFooter}
                                  {...(props.onRetrieve === undefined
                                    ? {}
                                    : { onRetrieve: props.onRetrieve })}
                                />
                              </LiveInstanceProvider>
                            </DerivedSessionLogProvider>
                          </PluginPresenceProvider>
                        </LocalReferenceProvider>
                      </ThumbnailSourceProvider>
                    ) : null}
                  </div>
                  {props.route === 'transcript' ? (
                    <>
                      <ScrollToLatest
                        pane={view.pane}
                        stickKey={props.transcript.lastSeq}
                        jumpKey={userSignal}
                      />
                    </>
                  ) : null}
                </div>
                {props.composer}
              </Fragment>
            )}
          </div>
          {/*
           * **只有真的有两列时才摆这根条。** 窄窗口（≤760px）那一档预览是盖住整屏的
           * 浮层，没有第二列可分——摆一根拖不动的比不摆更糟。
           *
           * 判据取 `useCompactViewport`，与样式表那条断点同源（`COMPACT_VIEWPORT_MAX`）：
           * 只靠 CSS `display: none` 藏起来的话，「不渲染」就成了一句代码不兑现的话，
           * 而下一个人读注释会以为判据在这里。
           */}
          {resizable ? resize.handle : null}
          {inspectorMounted ? (
            <ConversationInspector
              hidden={!inspectorVisible}
              state={inspector}
              sessionId={props.sessionId}
              paneRef={resize.paneRef}
              rows={props.transcript.rows}
              background={background}
              workspaceFiles={props.workspaceFiles}
              view={props.view}
              files={props.files}
              fileActions={props.fileActions}
              onOpenExternally={props.onOpenExternally}
              sections={sections}
              {...activityPluginsOf(props)}
            />
          ) : null}
        </div>
      </RequestInteractionProvider>
      {/* 观察面弹窗在会话键与对话页分支之外：切会话、离开对话页都不卸载（A 类保留）。 */}
      {retainedOverlaysOf(props, overlays)}
      <ManagementArea
        visible={props.composerPlacement === 'hidden'}
        workbench={props.routeLayout === 'workspace'}
        catalogPage={props.catalogPage}
        paneRef={view.setPane}
        error={props.error}
      >
        {props.management}
      </ManagementArea>
    </main>
  );
}
