import {
  PagePreviewPane,
  RequestInteractionProvider,
  useTranscriptPreviewResize,
} from '@/features/conversation/index.js';
import { headRequest, type RequestAnswer } from '@/features/conversation/model/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import { Launchpad } from '@/app/composition/Launchpad.js';
import type { AppState } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import type { MainRoute } from '@/app/routing/nav.js';
import { pluginSurfaceLayout } from '@/app/routing/plugin-surfaces.js';
import {
  ScrollToLatest,
  TranscriptPane,
  type ExternalExecutionLookup,
} from '@/features/conversation/index.js';
import { useBackgroundProcesses } from '@/features/conversation/application/index.js';
import type {
  ConversationService,
  SubagentLogPort,
  TeamBoardData,
} from '@/features/conversation/model/index.js';
import { type TranscriptState } from '@/features/conversation/model/index.js';
import { PreviewOverlay } from '@/features/library/index.js';
import { ThumbnailSourceProvider, type ThumbnailSource } from '@/features/conversation/index.js';
import type { SummonPort } from '@/features/skill-catalog/application/index.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { cx } from '@/shared/lib/cx.js';
import { useCompactViewport } from '@/shared/lib/use-compact-viewport.js';
import styles from '@/shared/ui/layout.module.css';
import type { WorkItemView } from '@topos/core/protocol';
import type { ReactNode } from 'react';
import { useStableCallback } from '@/shared/lib/use-stable-callback.js';
import type { useWorkspaceNavigation } from './use-workspace-navigation.js';
import { lastUserSignal } from '@/features/conversation/model/index.js';
import type { QueuedItem } from '@/platform/host/contracts/queued-item.js';
import type { WorkspaceBrowserPort } from '@/features/workspaces/model/index.js';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Button } from 'antd';
import { X } from '@phosphor-icons/react';
import { ConversationMonitor } from './ConversationMonitor.js';
import type { BackgroundProcessPort } from '@/features/conversation/model/index.js';

const WorkspaceFileBrowser = lazy(() =>
  import('@/features/workspaces/index.js').then(({ WorkspaceFileBrowser }) => ({
    default: WorkspaceFileBrowser,
  })),
);

export interface ConversationWorkspaceProps {
  onAnswer?: ((answer: RequestAnswer) => Promise<boolean>) | undefined;
  sendShortcut?: ComposerSendShortcut | undefined;
  composerPlacement: 'launchpad' | 'transcript' | 'hidden';
  userName: string;
  current: AppState['sessions'][number] | undefined;
  transcript: TranscriptState;
  historicalDurations?: readonly (number | undefined)[] | undefined;
  historicalFinishedAts?: readonly (number | undefined)[] | undefined;
  historicalRunIds?: readonly (string | undefined)[] | undefined;
  library: readonly LibraryRow[];
  /** 宿主按上限没有回的件数。转录顶上那句降级交代靠它。 */
  libraryOmitted: number;
  board: TeamBoardData;
  /**
   * 会话那一族的宿主口子。这里只用它取后台进程那一节的内容与「停止」。
   * **没连上时是 `undefined`**，那一节因此整个不存在——接不上的结果是明确的少一块，
   * 不是一个点了没反应的按钮（`preview.seam` 那条样板）。
   */
  conversationService?: ConversationService | undefined;
  subagentLog?: SubagentLogPort | undefined;
  workTree?: readonly WorkItemView[] | undefined;
  summon?: SummonPort | undefined;
  actions?: HostActions | undefined;
  readonly route: MainRoute;
  readonly sessionId: string | null;
  readonly management: ReactNode;
  readonly header: (controls: {
    readonly inspectorOpen: boolean;
    readonly onToggleInspector: () => void;
  }) => ReactNode;
  readonly workspaceFiles?:
    | { browser: WorkspaceBrowserPort | undefined; workspaceId: string; onClose: () => void }
    | undefined;
  readonly composer: ReactNode;
  readonly externalTasks?: ReactNode;
  readonly externalTurnActions?: ((instructionId: string) => ReactNode) | undefined;
  readonly externalExecution?: ExternalExecutionLookup | undefined;
  readonly error: ReactNode;
  readonly onOpenLibrary: () => void;
  readonly onOpenWorkspaceFiles: () => void;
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
  readonly view: Pick<
    ReturnType<typeof useWorkspaceNavigation>,
    | 'visiblePreview'
    | 'visiblePage'
    | 'dismissPagePreview'
    | 'pane'
    | 'setPane'
    | 'openTranscriptArtifact'
    | 'setTranscriptPreview'
  >;
  /**
   * 把一个地址交给系统浏览器。
   *
   * **不给不等于不摆那个按钮**：不给时那一格自己去问平台还有没有这条路
   * （`PagePreviewPane` 里那段）。这一格留着是为了让用例把它换掉。
   */
  readonly onOpenExternally?: ((url: string) => void) | undefined;
}
/**
 * 预览列。**同一时刻只立一格。**
 *
 * 用户主动打开工作区文件栏时先显示它；其他情况下网页排在产物预览前面。
 * 同时只显示一格，避免两份内容争夺右栏。打开工作区文件栏会清掉已有预览，
 * 而从对话打开其他产物时文件栏会让位。
 */
function PreviewColumn(props: ConversationWorkspaceProps) {
  const { view } = props;
  if (props.workspaceFiles) {
    return (
      <Suspense fallback={null}>
        <WorkspaceFileBrowser {...props.workspaceFiles} embedded />
      </Suspense>
    );
  }
  if (view.visiblePage !== null) {
    return (
      <PagePreviewPane
        url={view.visiblePage.url}
        opened={view.visiblePage.opened}
        onClose={view.dismissPagePreview}
        {...(props.onOpenExternally === undefined
          ? {}
          : { onOpenExternally: props.onOpenExternally })}
      />
    );
  }
  if (view.visiblePreview === null) {
    return null;
  }
  const item = view.visiblePreview;
  return (
    <PreviewOverlay
      item={item}
      metadata={props.library.find((row) => row.id === item.id)}
      {...(props.actions === undefined ? {} : { onReveal: props.actions.revealArtifact })}
      onClose={() => view.setTranscriptPreview(null)}
    />
  );
}

function InspectorColumn(props: {
  workspace: ConversationWorkspaceProps;
  paneRef: (node: HTMLDivElement | null) => void;
  background: BackgroundProcessPort | undefined;
  tab: 'monitor' | 'preview';
  onTab: (tab: 'monitor' | 'preview') => void;
  onClose: () => void;
}) {
  const { workspace } = props;
  const monitorOpen = workspace.route === 'transcript';
  const previewOpen =
    workspace.workspaceFiles !== undefined ||
    workspace.view.visiblePreview !== null ||
    workspace.view.visiblePage !== null;
  let body: ReactNode;
  if (monitorOpen && props.tab === 'monitor') {
    body = (
      <ConversationMonitor
        rows={workspace.transcript.rows}
        tree={workspace.workTree ?? []}
        summon={workspace.summon}
        board={workspace.board}
        background={props.background}
      />
    );
  } else if (previewOpen) {
    body = <PreviewColumn {...workspace} />;
  } else {
    body = (
      <div className={styles.inspectorEmpty}>
        <p>正在打开工作区文件…</p>
      </div>
    );
  }
  return (
    <div
      ref={props.paneRef}
      className={styles.previewColumn}
      data-preview-column="true"
      {...(workspace.workspaceFiles === undefined
        ? {}
        : { 'data-testid': 'workspace-file-column' })}
    >
      {monitorOpen ? (
        <header className={styles.inspectorHeader} data-inspector-header="true">
          <Button
            type="text"
            data-inspector-tab="monitor"
            aria-current={props.tab === 'monitor' ? 'page' : undefined}
            onClick={() => props.onTab('monitor')}
          >
            任务监控
          </Button>
          <Button
            type="text"
            data-inspector-tab="preview"
            aria-current={props.tab === 'preview' ? 'page' : undefined}
            onClick={() => props.onTab('preview')}
          >
            文件预览
          </Button>
          <Button
            type="text"
            className={styles.inspectorClose ?? ''}
            data-inspector-close="true"
            aria-label="关闭侧边栏"
            title="关闭侧边栏"
            onClick={props.onClose}
          >
            <X size={18} />
          </Button>
        </header>
      ) : null}
      <div className={styles.inspectorBody}>{body}</div>
    </div>
  );
}

function useInspectorState(props: ConversationWorkspaceProps) {
  const { view } = props;
  const previewOpen =
    props.workspaceFiles !== undefined || view.visiblePreview !== null || view.visiblePage !== null;
  const monitorOpen = props.route === 'transcript';
  const compact = useCompactViewport();
  const [rightTab, setRightTab] = useState<'monitor' | 'preview'>(
    previewOpen ? 'preview' : 'monitor',
  );
  const [inspectorVisible, setInspectorVisible] = useState(false);
  useEffect(() => {
    setRightTab(previewOpen ? 'preview' : 'monitor');
  }, [previewOpen, view.visiblePreview?.id, view.visiblePage?.url]);
  useEffect(() => {
    setInspectorVisible(false);
  }, [props.sessionId, compact]);
  const visibleRight = previewOpen || (monitorOpen && inspectorVisible);
  const closeInspector = useCallback(() => {
    setInspectorVisible(false);
    props.workspaceFiles?.onClose();
    if (view.visiblePage !== null) {
      view.dismissPagePreview();
    }
    if (view.visiblePreview !== null) {
      view.setTranscriptPreview(null);
    }
    document.querySelector<HTMLButtonElement>('[data-inspector-toggle]')?.focus();
  }, [props.workspaceFiles, view]);
  const toggleInspector = () => {
    if (visibleRight) {
      closeInspector();
      return;
    }
    setRightTab('monitor');
    setInspectorVisible(true);
  };
  const selectTab = (tab: 'monitor' | 'preview') => {
    setRightTab(tab);
    if (tab === 'preview' && props.workspaceFiles === undefined) {
      props.onOpenWorkspaceFiles();
    }
  };
  useEffect(() => {
    if (!visibleRight) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeInspector();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeInspector, visibleRight]);
  return {
    previewOpen,
    monitorOpen,
    compact,
    rightTab,
    selectTab,
    visibleRight,
    toggleInspector,
    closeInspector,
  };
}

export function ConversationWorkspace(props: ConversationWorkspaceProps) {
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
  /*
   * 交给转录的事件回调在这里钉住身份：转录是 `memo` 过、按身份比较入参的，而这几样在
   * 上游每次渲染都现造。本组件每帧都渲染，钉住的回调因此始终指向最新那一份逻辑——
   * 「打开文件」捕获着预览列此刻的状态，拿旧的那份会关不掉网页那一格。
   */
  const openTranscriptArtifact = useStableCallback(view.openTranscriptArtifact);
  const openLibrary = useStableCallback(() => props.onOpenLibrary());
  const closeTranscriptPreview = useStableCallback(() => view.setTranscriptPreview(null));
  const {
    previewOpen,
    monitorOpen,
    compact,
    rightTab,
    selectTab,
    visibleRight,
    toggleInspector,
    closeInspector,
  } = useInspectorState(props);
  const header = props.header({ inspectorOpen: visibleRight, onToggleInspector: toggleInspector });
  /**
   * 有没有第二列可分。**算一次、两处都用它**（栅格排几轨、摆不摆那根条）——
   * 两处各写一遍同一个表达式，就是"判据有两份"那个毛病的下一次发作。
   */
  const resizable = visibleRight && !compact;
  const resize = useTranscriptPreviewResize();
  const head = headRequest(props.current?.pendingRequests ?? []);
  const pending = props.route === 'transcript' ? head : undefined;
  return (
    <RequestInteractionProvider
      key={props.sessionId}
      pending={props.onAnswer === undefined ? undefined : pending}
      onAnswer={props.onAnswer ?? (async () => false)}
      sendShortcut={props.sendShortcut}
    >
      <main className={styles.main} data-main={props.route} data-session-id={props.sessionId ?? ''}>
        {monitorOpen ? null : header}
        {props.composerPlacement === 'launchpad' ? (
          <div className={cx(styles.body, styles.bodyCentered)} data-scroll-pane="true">
            <div className={styles.launchpadAxis} data-launchpad-axis="true">
              <Launchpad userName={props.userName} />
              {props.error}
              {props.composer}
            </div>
          </div>
        ) : (
          <div
            ref={resize.contentRef}
            className={styles.workArea}
            data-work-area="true"
            data-transcript-preview-open={String(previewOpen)}
            data-inspector-open={String(visibleRight)}
            /*
             * **轨道数与「摆不摆这根条」读同一个值。** 各判一次的下场是边界那一像素上
             * 两边不一致：媒体查询读的是小数视口宽度、`innerWidth` 是整数，760.5px 时
             * CSS 仍排三轨而 React 已经不摆条了，预览列会被自动放进那条 8px 轨里——
             * 整块预览压成八个像素宽。
             */
            data-transcript-preview-resizable={String(resizable)}
            style={resize.style}
          >
            <div className={styles.conversationColumn} data-conversation-column="true">
              {monitorOpen ? header : null}
              <div className={styles.stage} data-scroll-stage="true">
                <div
                  className={cx(
                    styles.body,
                    props.route === 'transcript' ? styles.bodyTranscript : undefined,
                    pluginSurfaceLayout(props.route) === 'workbench'
                      ? styles.bodyWorkbench
                      : undefined,
                  )}
                  {...(props.route === 'transcript' ? {} : { 'data-scroll-pane': 'true' })}
                  ref={props.route === 'transcript' ? undefined : view.setPane}
                >
                  {props.error}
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
                      <TranscriptPane
                        key={props.current?.sessionId ?? 'empty-transcript'}
                        transcript={props.transcript}
                        {...(props.historicalDurations === undefined
                          ? {}
                          : { historicalDurations: props.historicalDurations })}
                        {...(props.historicalFinishedAts === undefined
                          ? {}
                          : { historicalFinishedAts: props.historicalFinishedAts })}
                        {...(props.historicalRunIds === undefined
                          ? {}
                          : { historicalRunIds: props.historicalRunIds })}
                        session={props.current}
                        externalTurnActions={props.externalTurnActions}
                        externalExecution={props.externalExecution}
                        library={props.library}
                        libraryOmitted={props.libraryOmitted}
                        board={props.board}
                        scrollPaneRef={view.setPane}
                        onOpenLibrary={openLibrary}
                        onOpenFile={openTranscriptArtifact}
                        {...(visiblePreview === null ? {} : { sidePreviewId: visiblePreview.id })}
                        onCloseSidePreview={closeTranscriptPreview}
                        {...(props.onRetrieve === undefined
                          ? {}
                          : { onRetrieve: props.onRetrieve })}
                        {...(props.subagentLog === undefined
                          ? {}
                          : { subagentLog: props.subagentLog })}
                      />
                    </ThumbnailSourceProvider>
                  ) : null}

                  {/*
                   * 编辑页那一半要的东西（工作区、模型、技能、专家，以及"去配模型"
                   * 与"去管理技能"两个出口）**在这里装**：它们全是骨架早就拿在手里
                   * 的 props，而 `useAutomation` 那一侧只认识宿主。
                   */}
                  {props.management}
                </div>
                {props.route === 'transcript' ? (
                  <>
                    <ScrollToLatest
                      pane={view.pane}
                      stickKey={props.transcript.lastSeq}
                      jumpKey={userSignal}
                    />
                    {props.externalTasks}
                  </>
                ) : null}
              </div>
              {props.composer}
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
            {visibleRight ? (
              <InspectorColumn
                workspace={props}
                paneRef={resize.paneRef}
                background={background}
                tab={rightTab}
                onTab={selectTab}
                onClose={closeInspector}
              />
            ) : null}
          </div>
        )}
      </main>
    </RequestInteractionProvider>
  );
}
