/* eslint-disable max-lines -- 转录行按严格时序共同投影，暂不跨文件拆散。 */
import { Alert } from 'antd';
import { Terminal, Warning } from '@phosphor-icons/react';
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useStableCallback } from '@/shared/lib/use-stable-callback.js';

import { type UiSession } from '@/features/conversation/model/session.js';
import { noticeToneOf } from '@/shared/lib/agent-identity.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
// 时刻与耗时的说法**全应用只有一份**——理由见 `moment-text.ts`。
import { EXTERNAL_PROVIDER_ICONS } from '@/shared/ui/provider-brand-icons.js';
import { ProductAvatar } from '@/shared/ui/ProductAvatar.js';
import { ProviderIcon } from '@/shared/ui/ProviderIcon.js';
import { cx } from '@/shared/lib/cx.js';

/**
 * 这一轮**是谁、在哪儿干的**。
 *
 * 键是那一轮的运行标识（外部那条路上它同时是本轮指令的标识，`externalTurnActions` 用的
 * 是同一个键）。**由上层查**：转录只认自己手上的行，而"这一轮属于哪个外部任务"住在
 * 外部 Agent 那一侧的任务表里。
 *
 * 查不到就交 `undefined`，界面据此少摆一格而不是编一个——历史回放、非 Git 目录、
 * 宿主还没答上来，都会走到这一档。
 */
export type ExternalExecutionLookup = (instructionId: string) =>
  | {
      readonly provider?: 'codex' | 'claude' | 'gemini' | 'antigravity';
      readonly project?: string;
      /**
       * **这一段挂在哪位成员名下**（团队派活那条路才有）。
       *
       * 与 `speaker` 是两个问题：那一格是**产品名**（`Claude Code`），这一格是**团里的
       * 哪个位置**（`复核` / `勘察`）。只留产品名的后果实测过——团长会话里 9195 条成员
       * 执行帧，每一条只说得出 `agent: "Claude Code"`；同一个产品上并行跑着的两位成员，
       * 在屏幕上是同一个人。
       *
       * 缺席即「这不是成员派出来的那条任务」，界面据此把这一段判成 `external` 而不是
       * `member`——**不编一个名字**。
       */
      readonly member?: string;
    }
  | undefined;
import {
  emptyBoard,
  type TeamBoardData,
} from '@/features/conversation/model/activity/team-board-data.js';
import { sessionArtifactsOf } from '@/features/conversation/model/session-files.js';
import {
  collapseTurnArtifacts,
  dedupeIdsByRunOf,
  shelfArtifacts,
} from '@/features/conversation/model/transcript/transcript-artifacts.js';
import type { SubagentLogPort } from '@/features/conversation/model/transcript/subagent-log.js';
import {
  splitMemberTurns,
  type MemberTurn,
} from '@/features/conversation/model/transcript/member-turns.js';
import {
  dispatchToolIds,
  groupMembers,
  isDurationOnly,
  mergeNotices,
} from '@/features/conversation/model/transcript/transcript-groups.js';
import {
  groupTurns,
  projectRequestRow,
  surfaceRows,
  windowRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptBlock,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TeamBoard } from '@/features/conversation/ui/activity/TeamBoard.js';
import { RequestCard } from '@/features/conversation/ui/requests/RequestCard.js';
import { PluginViewCard } from '@/features/conversation/ui/transcript/PluginViewCard.js';
import {
  LatestCardsProvider,
  latestCardArrivalOf,
} from '@/features/conversation/ui/transcript/plugin-card-context.js';
import { hasUnsettledMark } from '@/features/conversation/ui/transcript/PresentationItems.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { TurnProcessSummary } from '@/features/conversation/ui/transcript/TurnProcessSummary.js';
import { ArtifactRow, ArtifactShelf } from '@/features/conversation/ui/transcript/ArtifactShelf.js';
import { UserMessage } from '@/features/conversation/ui/transcript/UserMessage.js';
import { MessageCopyButton } from '@/features/conversation/ui/transcript/MessageCopyButton.js';
import { UserMessageCopy } from '@/features/conversation/ui/transcript/UserMessageCopy.js';
import { ConversationOutline } from '@/features/conversation/ui/transcript/ConversationOutline.js';
import {
  type TranscriptVirtualItem,
  useTranscriptVirtualizer,
} from '@/features/conversation/ui/transcript/use-transcript-virtualizer.js';
import styles from '@/features/conversation/ui/transcript/app-transcript.module.css';
import { FileTruncationNotice } from '@/shared/ui/FileTruncationNotice.js';
import {
  ExplainOverlay,
  PreviewOverlay,
  openLibraryRow,
  type RetrievedPayload,
} from '@/features/library/index.js';
import {
  libraryIndexOf,
  libraryItemOf,
  type ArtifactExplanation,
  type LibraryIndex,
} from '@/features/library/model/index.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { durationTextOf, timeTextOf } from '@/shared/lib/moment-text.js';

/**
 * 一屏最多渲染多少行。
 *
 * 五十行太少——一次带十来个工具调用的 turn 就能超过它，而重连回放整份日志更是
 * 必然。这个数是**渲染成本的上限**，不是"用户能看到多少历史"：真要往回翻更远，
 * 该做的是分页（`visibleRows` 就是给那件事留的），不是把窗口调大。
 */
const TRANSCRIPT_WINDOW = 400;
const USER_TURN_ESTIMATE = 112;
const ASSISTANT_TURN_ESTIMATE = 280;

/**
 * 转录。**`memo` 过、按身份比较每一个入参**：界面状态挂在根组件一个 reducer 上，任何
 * 一条会话的任何一帧都让整棵树重渲，而这里是全应用最重的一块。
 *
 * **事件回调也按身份比，不许只看「给没给」。** 那样比的话，只有回调换了身份的那次
 * 上游渲染会被挡掉，转录手里留着旧闭包：「打开文件」捕获着预览列当时的状态，网页预览
 * 推来之后再点文件，按旧状态去关网页那一格，关不掉（`transcript-stale-handler.test.tsx`）。
 * 让 memo 生效的办法是上游把回调钉住身份（`ConversationWorkspace` 里的 `useStableCallback`）。
 */
export const TranscriptPane = memo(TranscriptPaneView);

/**
 * **已经翻篇的那一轮**的相位。
 *
 * 会话相位（`UiSession.phase`）是**会话级**的一个值：它说的是"此刻那一次运行到哪一步
 * 了"。而转录里有很多块。从前这里把同一个相位原样发给每一块，于是会话一开跑，**整屏
 * 历史回答同时挂上「思考中」**——用户实测原话：「下一轮对话的状态，会影响之前轮次的
 * 状态」。这不是迟到帧串错了轮次（那条是 `turn-isolation.test.tsx`），事件都在自己那
 * 一块里；错在把一个会话级的**状态**当成了每一块都有的属性。
 *
 * 判据是**位置**，不是行上的标志位：**用户又说话了，就意味着上面那一块已经翻篇**。
 * 于是最后一块若是用户那一句（新一轮还一帧没到），没有任何助手块与末位下标相等，
 * 这一刻一块都不显示进行中——把相位倒挂回上一块正是要修的那件事。
 *
 * 不拿"这一块的行还没定稿"当判据：被中止或出错的段**收不到 `message.end`**
 * （`loop/step.ts` 的 `endTextSegments` 明写"请求失败或被中止时不发"），那种块会永远
 * 停在未定稿上——拿它当判据等于让每一次中止都留下一块永远"思考中"的历史。
 *
 * **代价说清楚**：用户在上一轮还在写字时就插了下一句（`host.ts` 的 `submit` 见
 * `phase === 'running'` 就只入队、不改相位，而本机当场补一行用户消息），那一块于是
 * 不再是最后一块——它会一边继续吐字一边标着"已收场"。要修得准，判据得是"这一块的
 * 那次运行收场没有"，而客户端今天只有 `run-ledger.ts` 说得出这件事，它还没通到这里。
 * 两害相权：那是一个转瞬即逝的窗口，而修掉的那个是**整屏历史长期挂着"思考中"**。
 *
 * 值本身**不是"会话闲着"**，而是"这一块自己不在跑了"：两件事恰好用同一个值表达，
 * 说的不是同一回事，所以给它一个名字而不是就地写 `'idle'`。
 */
const SETTLED: UiSession['phase'] = 'idle';

function TranscriptPaneView(props: {
  footer?: import('react').ReactNode;
  externalTurnActions?: ((instructionId: string) => ReactNode) | undefined;
  externalExecution?: ExternalExecutionLookup | undefined;
  transcript: TranscriptState;
  session: UiSession | undefined;
  library?: readonly LibraryRow[];
  /**
   * 上面那份产物表里，**宿主按上限没有回的件数**。
   *
   * 有它就在转录顶上说一句「这条任务共产生 N 份文件，此处显示最近 M 份」。
   * 不说的话用户看到的是产物凭空少了一批，而没有任何一处解释得了
   * （`rules/user-facing-copy.md`：静默降级不可接受）。
   */
  libraryOmitted?: number;
  onOpenLibrary?: () => void;
  onOpenFile?: (id: string) => void;
  /** 工作区级那份预览此刻摆的是哪一件，以及怎么关掉它。内嵌卡的互斥盯的是这一格。 */
  sidePreviewId?: string | undefined;
  onCloseSidePreview?: (() => void) | undefined;
  onRetrieve?: (id: string) => Promise<RetrievedPayload | undefined>;
  onExplain?: (id: string) => Promise<ArtifactExplanation | undefined>;
  scrollPaneRef?: ((node: HTMLDivElement | null) => void) | undefined;
  /**
   * 这条会话所属团队的黑板。**运行时产物，属于对话流**——它此前只长在连接器页那排
   * 静态目录里，于是派完一队人，转录里一个字都没有（见 `TeamBoard.tsx`）。
   */
  board?: TeamBoardData;
  /**
   * 历史日志 `run.settled.usage.wallMs` 按运行顺序折出的真实墙钟。
   * 不能用回放帧末尾那个现编的 0，也不能用帧时刻相减伪造。
   */
  historicalDurations?: readonly (number | undefined)[];
  /** 与助手轮次对齐的原运行收场时刻。 */
  historicalFinishedAts?: readonly (number | undefined)[];
  /** 与助手轮次对齐的原运行标识；历史产物据此回到产生它的那一轮。 */
  historicalRunIds?: readonly (string | undefined)[];
  /**
   * 「今天」是哪一天，用来决定时刻要不要带上日期。**读一次钉住**，别每次重渲都读——
   * 与诊断页的失败清单同一条（`FailureGroupList`）。传进来是为了测得出跨天那一档。
   */
  today?: number;
  /**
   * 回读子代理执行记录的口子。**只读**（见 `SubagentLogView.tsx` 的文件头）。
   *
   * **不给即那个入口整个不出现**：没连上后台服务、还没有当前会话时就是这一档，
   * 摆一个点了只会说"读不到"的按钮，比不摆糟。
   */
  subagentLog?: SubagentLogPort | undefined;
}) {
  const [preview, setPreview] = useState<(RetrievedPayload & { id: string; name: string }) | null>(
    null,
  );
  const [mountedAt] = useState(() => Date.now());
  const today = props.today ?? mountedAt;
  const [explained, setExplained] = useState<ArtifactExplanation | null>(null);
  /*
   * **按标识查一条产物走表，不扫整份数组**（全文在 `library-index.ts`）。
   * 这一路挂在"点开转录里的一行"上，每点一次扫一遍是它本来就不该有的形状。
   */
  const libraryIndex = useMemo(() => libraryIndexOf(props.library ?? []), [props.library]);
  /*
   * **事件回调在这里钉住身份。** 上游每次渲染都现造它们，而下面的用户消息、过程卡都是
   * `memo` 过的；这几样只在点击时调用，取最新那一份即可（`useStableCallback`）。
   * 「给没给」本身仍然要跟着入参走——界面据它决定摆不摆那个入口。
   */
  const openFileNow = mentionFileOpener(props, libraryIndex, setPreview, setExplained);
  const stableOpenFile = useStableCallback((id: string) => openFileNow?.(id));
  const onOpenFile = openFileNow === undefined ? undefined : stableOpenFile;
  const stableOpenLibrary = useStableCallback(() => props.onOpenLibrary?.());
  const onOpenLibrary = props.onOpenLibrary === undefined ? undefined : stableOpenLibrary;
  const stableRetrieve = useStableCallback((id: string) =>
    props.onRetrieve === undefined ? Promise.resolve(undefined) : props.onRetrieve(id),
  );
  const onRetrieve = props.onRetrieve === undefined ? undefined : stableRetrieve;
  /*
   * **此刻真正立着的那份预览是谁。** 宿主给了 `onOpenFile` 时立起来的是工作区级那份
   * （`props.sidePreviewId`），没给时才是本地这份。内嵌卡的互斥要盯的是**立着的那一份**——
   * 盯错了状态的下场是判据恒假、互斥一次都不触发，而组件孤立态的用例照样全绿。
   */
  const sidePreviewId = props.sidePreviewId ?? preview?.id;
  const closeSidePreview = useStableCallback(() => {
    props.onCloseSidePreview?.();
    setPreview(null);
  });
  /*
   * **这一遍是整份产物表上的线性扫描**，因此按"表 + 会话"记忆一次：会话没换、表没换
   * 时不必每次重画都重算。上限落地之后表已经小了，但这一句本来就不该跟着每一帧走。
   */
  const sessionArtifacts = useMemo(
    () => sessionArtifactsOf(props.library ?? [], props.session?.sessionId ?? null),
    [props.library, props.session?.sessionId],
  );
  const pendingRequests = props.session?.pendingRequests;
  const pendingHead = pendingRequests?.[0]?.id;
  /*
   * **整条派生链按它真正的输入记住。** 它是对全部行的十来遍遍历；输入没变（别的会话来帧、
   * 本地预览开关）就不必重走。当前会话每来一个 delta 行数组都会换，那时照常重算。
   */
  const layout = useMemo(
    () =>
      transcriptLayoutOf({
        rows: props.transcript.rows,
        durations: props.historicalDurations ?? NO_VALUES,
        finishedAts: props.historicalFinishedAts ?? NO_VALUES,
        runIds: props.historicalRunIds ?? NO_VALUES,
        pendingHead,
        externalExecution: props.externalExecution,
        sessionArtifacts,
      }),
    [
      props.transcript.rows,
      props.historicalDurations,
      props.historicalFinishedAts,
      props.historicalRunIds,
      pendingHead,
      props.externalExecution,
      sessionArtifacts,
    ],
  );
  const { blocks, split, durationByRowId, finishedAtByRowId, artifactRowsByBlock } = layout;
  const phase = props.session?.phase ?? SETTLED;
  const pendingIds = useMemo(
    () => pendingRequests?.map((item) => item.id) ?? NO_VALUES,
    [pendingRequests],
  );
  const outcomes = props.session?.requestOutcomes ?? NO_OUTCOMES;
  const blockKeys = useMemo(() => blocks.map(blockKeyOf), [blocks]);
  const latestCards = useMemo(
    () => latestCardArrivalOf(props.transcript.rows),
    [props.transcript.rows],
  );
  const estimateTurnSize = useCallback(
    (index: number) =>
      blocks[index]?.kind === 'user' ? USER_TURN_ESTIMATE : ASSISTANT_TURN_ESTIMATE,
    [blocks],
  );
  const virtual = useTranscriptVirtualizer({ keys: blockKeys, estimateSize: estimateTurnSize });
  const { setPane } = virtual;
  const scrollPaneRef = props.scrollPaneRef;
  const setScrollPane = useCallback(
    (node: HTMLDivElement | null) => {
      setPane(node);
      scrollPaneRef?.(node);
    },
    [scrollPaneRef, setPane],
  );
  return (
    <LatestCardsProvider latest={latestCards}>
      <section
        data-view="transcript"
        data-preview-open={String(preview !== null)}
        className={styles.transcriptLayout}
      >
        <div
          className={styles.conversationPane}
          data-scroll-pane="true"
          data-primary-scroll-region="true"
          ref={setScrollPane}
        >
          <div className={styles.list}>
            {/*
             * **少显示了就得说出来，且要说在正文之前。**
             *
             * 这一份产物表是带上限拉回来的（`SESSION_LIBRARY_LIMIT`）。不说的话，
             * 一条产出过六万份文件的会话在屏幕上看起来就是"产物少了一批"，而用户没有
             * 任何办法分辨那是被截断了还是根本没生成。
             */}
            <FileTruncationNotice
              surface="transcript"
              shown={sessionArtifacts.length}
              omitted={props.libraryOmitted ?? 0}
            />
            <div
              className={styles.virtualCanvas}
              data-transcript-virtual-canvas="true"
              ref={virtual.setCanvas}
              style={{ height: virtual.totalSize }}
            >
              {virtual.visibleItems.map((item) => {
                const block = blocks[item.index];
                if (block === undefined) {
                  return null;
                }
                return (
                  <VirtualTurn
                    key={item.key}
                    item={item}
                    last={item.index === blocks.length - 1}
                    measure={virtual.measureElement}
                  >
                    {block.kind === 'user' ? (
                      <UserTurn
                        row={block.row}
                        today={today}
                        {...(onOpenFile === undefined ? {} : { onOpenFile })}
                      />
                    ) : (
                      <AssistantTurn
                        rows={block.rows}
                        memberTurns={split.turns}
                        ownedWorkItems={split.ownedWorkItems}
                        externalTurnActions={props.externalTurnActions}
                        externalExecution={props.externalExecution}
                        today={today}
                        phase={item.index === blocks.length - 1 ? phase : SETTLED}
                        pendingIds={pendingIds}
                        outcomes={outcomes}
                        board={props.board ?? NO_BOARD}
                        historicalDurationMs={firstDefined(block.rows, durationByRowId)}
                        historicalFinishedAt={firstDefined(block.rows, finishedAtByRowId)}
                        historicalArtifacts={artifactRowsByBlock.get(block.rows[0]?.id ?? '') ?? []}
                        onOpenLibrary={onOpenLibrary}
                        {...(onOpenFile === undefined ? {} : { onOpenArtifact: onOpenFile })}
                        {...(onRetrieve === undefined ? {} : { onRetrieve })}
                        {...(sidePreviewId === undefined ? {} : { sidePreviewId })}
                        onCloseSidePreview={closeSidePreview}
                        {...(props.subagentLog === undefined
                          ? {}
                          : { subagentLog: props.subagentLog })}
                      />
                    )}
                  </VirtualTurn>
                );
              })}
            </div>
            {props.footer}
          </div>
        </div>
        <ConversationOutline
          activeId={virtual.activeKey}
          blocks={blocks}
          onNavigate={virtual.scrollToKey}
        />
        {preview === null ? null : (
          <div className={styles.transcriptPreview}>
            <PreviewOverlay
              item={preview}
              metadata={props.library?.find((item) => item.id === preview.id)}
              onClose={() => setPreview(null)}
            />
          </div>
        )}
        {explained === null ? null : (
          <ExplainOverlay
            explained={explained}
            onClose={() => {
              setExplained(null);
            }}
          />
        )}
      </section>
    </LatestCardsProvider>
  );
}

function blockKeyOf(block: TranscriptBlock): string {
  return block.kind === 'user' ? block.row.id : (block.rows[0]?.id ?? 'assistant');
}

function firstDefined(
  rows: readonly GuiRow[],
  values: ReadonlyMap<string, number | undefined>,
): number | undefined {
  return rows.map((row) => values.get(row.id)).find((value) => value !== undefined);
}

function VirtualTurn(props: {
  readonly children: ReactNode;
  readonly item: TranscriptVirtualItem;
  readonly last: boolean;
  readonly measure: (index: number, node: HTMLElement | null) => void;
}) {
  const { item, measure } = props;
  const setNode = useCallback(
    (node: HTMLDivElement | null) => measure(item.index, node),
    [item.index, measure],
  );
  return (
    <div
      className={styles.virtualItem}
      data-virtual-index={item.index}
      data-virtual-last={String(props.last)}
      ref={setNode}
      style={{ transform: `translateY(${String(item.start)}px)` }}
    >
      {props.children}
    </div>
  );
}

const NO_VALUES: readonly never[] = [];
const NO_OUTCOMES: NonNullable<UiSession['requestOutcomes']> = {};
const NO_BOARD = emptyBoard();

/** 转录从行到块的那条派生链。纯函数，由 `TranscriptPaneView` 按输入记忆。 */
function transcriptLayoutOf(input: {
  rows: TranscriptState['rows'];
  durations: readonly (number | undefined)[];
  finishedAts: readonly (number | undefined)[];
  runIds: readonly (string | undefined)[];
  pendingHead: string | undefined;
  externalExecution: ExternalExecutionLookup | undefined;
  sessionArtifacts: readonly LibraryRow[];
}) {
  /*
   * **先过滤，再取末尾那一窗。**
   *
   * 从前是 `visibleRows(rows, 0, 50)`：窗口钉在开头，且截断发生在过滤之前。
   * 后果是超过五十行的对话里模型后面说的每个字都不显示（而 `ScrollToLatest`
   * 还在跟着 `lastSeq` 往下滚一片空白），被过滤掉的行还白占额度。
   */
  /*
   * **产物折叠必须发生在这里，不能等到棚里再折。**
   *
   * 窗口只有 `TRANSCRIPT_WINDOW` 行，产物行与正文行共用它：一轮灌进上千件产物时，
   * 正文在进棚之前就已经被 `windowRows` 丢掉了。实测原话「在工作区随便放个文件，
   * 对话内容就展示错乱了」说的正是这一段。
   */
  const surfaceAll = surfaceRows(input.rows);
  const collapsed = collapseTurnArtifacts(surfaceAll);
  const surface = collapsed.rows;
  const surfaceBlocks = groupTurns(surface);
  const durationByRowId = durationRowsOf(surfaceBlocks, input.durations);
  const finishedAtByRowId = assistantValuesByRowIdOf(surfaceBlocks, input.finishedAts);
  const visible = new Set(windowRows(surface, TRANSCRIPT_WINDOW).map((row) => row.id));
  const rows = surface.filter((row) => visible.has(row.id) || row.id === input.pendingHead);
  /*
   * 资料库那一路的去重集合：**这一轮已经在屏幕上有交代的那些产物**——画出来的那几行，
   * 加上被那条折叠行代表的那一批。三个时刻各对应一个踩过的坑，全文在 `dedupeIdsByRunOf`。
   */
  const dedupeIdsByRun = dedupeIdsByRunOf(rows, collapsed.folded);
  /*
   * **成员的执行段不作为顶层段渲染**（D10）：它并进名册里那一位自己的卡，
   * 一位成员在一屏里只画一次。吸附不到落点的那些原样留在这里（D14）。
   */
  const split = splitMemberTurns(groupTurns(rows), input.externalExecution);
  const blocks = split.blocks;
  const superseded = new Set(
    input.rows
      .filter((row) => row.kind === 'artifact' && row.status === 'superseded')
      .map((row) => row.id),
  );
  const artifacts = input.sessionArtifacts.filter((item) => !superseded.has(`artifact-${item.id}`));
  const artifactRowsByBlock = artifactRowsByBlockOf(
    surfaceBlocks,
    input.runIds,
    artifacts,
    dedupeIdsByRun,
  );
  return { blocks, split, durationByRowId, finishedAtByRowId, artifactRowsByBlock };
}

function durationRowsOf(
  blocks: ReturnType<typeof groupTurns>,
  durations: readonly (number | undefined)[],
): ReadonlyMap<string, number> {
  const byRow = new Map<string, number>();
  let assistantIndex = 0;
  for (const block of blocks) {
    if (block.kind !== 'assistant') {
      continue;
    }
    const duration = durations[assistantIndex];
    assistantIndex += 1;
    if (duration !== undefined) {
      for (const row of block.rows) {
        byRow.set(row.id, duration);
      }
    }
  }
  return byRow;
}

function assistantValuesByRowIdOf<T>(
  blocks: ReturnType<typeof groupTurns>,
  values: readonly (T | undefined)[],
): ReadonlyMap<string, T> {
  const byRow = new Map<string, T>();
  let assistantIndex = 0;
  for (const block of blocks) {
    if (block.kind !== 'assistant') {
      continue;
    }
    const value = values[assistantIndex];
    assistantIndex += 1;
    if (value !== undefined) {
      for (const row of block.rows) {
        byRow.set(row.id, value);
      }
    }
  }
  return byRow;
}

/** 资料库条目转成转录产物行；历史回放据 `runId` 把它放回原助手轮次。 */
function artifactRowOfLibraryItem(item: LibraryRow): GuiRow {
  return {
    id: `artifact-${item.id}`,
    kind: 'artifact',
    seq: 0,
    frozen: true,
    name: item.name,
    bytes: item.bytes,
  };
}

/**
 * 资料库里属于每一轮的产物，**去掉那一轮转录里已经有的**。
 *
 * `live` 由 `dedupeIdsByRunOf` 给出：这一轮已经在屏幕上有交代的那些产物（画出来的行 +
 * 被折叠行代表的那一批）。三个时刻的理由都写在那个函数上。
 *
 * 历史回放那一档天然不受影响，但**理由不是 `runId` 对不上**：`artifact.published` 是
 * agent 事件、不进会话日志（见 `plugin-artifact/src/register.ts` 的文件头），回放里
 * 压根没有产物行，集合因此为空，资料库那一路照常整批挂上。
 */
function artifactRowsByBlockOf(
  blocks: ReturnType<typeof groupTurns>,
  historicalRunIds: readonly (string | undefined)[],
  artifacts: readonly LibraryRow[],
  live: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, readonly GuiRow[]> {
  const byBlock = new Map<string, readonly GuiRow[]>();
  let assistantIndex = 0;
  for (const block of blocks) {
    if (block.kind !== 'assistant') {
      continue;
    }
    const runId = historicalRunIds[assistantIndex] ?? block.rows.find((row) => row.runId)?.runId;
    assistantIndex += 1;
    const blockId = block.rows[0]?.id;
    if (blockId === undefined || runId === undefined) {
      continue;
    }
    const known = live.get(runId) ?? new Set<string>();
    const rows = artifacts
      .filter((artifact) => artifact.runId === runId)
      .map(artifactRowOfLibraryItem)
      .filter((row) => !known.has(row.id));
    for (const row of block.rows) {
      byBlock.set(row.id, rows);
    }
  }
  return byBlock;
}

/** `memo` 过：行对象在 reducer 里只在自己变了时才换，打开文件的口子在上层钉住了身份。 */
const UserTurn = memo(function UserTurn(props: {
  row: GuiRow;
  today: number;
  onOpenFile?: (id: string) => void;
}) {
  const row = props.row;
  const text = row.text ?? row.preview ?? '';
  return (
    <article
      className={styles.userTurn}
      data-row={row.kind}
      data-role="user"
      data-outline-target={row.id}
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
    >
      {/*
       * **`data-selectable` 是这条气泡能被划选复制的唯一原因。** 桌面壳把整页
       * `user-select: none`（`native-chrome.css`），只在这个属性圈住的地方放开——
       * 用户自己打的这几句话正是他最想原样复制走的内容之一。
       */}
      <div className={styles.userBubble} data-selectable>
        <UserMessage
          text={text}
          {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
        />
      </div>
      {/*
       * 动作行与助手那一侧同构：复制在左、时刻在右，整行右对齐。常驻而不是悬停才出现
       * ——桌面壳把整页 `user-select: none`，hover-only 的控件在这里既不可发现、键盘
       * 也够不到，而这颗按钮正是为"划选复制拿不到芯片"才存在的。
       */}
      <div className={styles.userActions} data-user-actions="true">
        {/*
         * **一句话都没有就不摆这颗按钮。** 空气泡上点一下会把用户剪贴板里原有的东西
         * 换成空串——那是净损失，而屏幕上只表现为一个对勾。
         */}
        {text.trim() === '' ? null : <UserMessageCopy text={text} />}
        {/*
         * **没记下时刻就整格不出现。** 历史会话里那句话确实没留下时刻（协议里没有
         * "用户消息"事件，日志里也不带 `at`），随手补一个"此刻"等于把今天说成当时，
         * 而屏幕上看不出区别。
         */}
        {row.at === undefined ? null : (
          <time className={styles.userAt} data-user-at={String(row.at)}>
            {timeTextOf(row.at, props.today)}
          </time>
        )}
      </div>
    </article>
  );
});

/**
 * 这一轮的**脸**。
 *
 * 三档，判据只此一处：本机那一位有品牌标志就用它自己的；认不出是哪一家时退回一枚终端
 * 图标（历史回放、宿主还没答上来都会走到这一档）；其余是产品自己的标志。
 */
function TurnFace(props: {
  speaker: string | undefined;
  provider: 'codex' | 'claude' | 'gemini' | 'antigravity' | undefined;
}) {
  if (props.speaker === undefined) {
    return <ProductAvatar className={styles.brandAvatar} />;
  }
  if (props.provider === undefined) {
    return <Terminal size={18} aria-hidden="true" />;
  }
  return (
    <ProviderIcon
      provider={props.provider}
      icon={EXTERNAL_PROVIDER_ICONS[props.provider]}
      size={20}
    />
  );
}

/**
 * 这一轮的**段头**：谁 / 跑在谁身上 / 到哪一步 / 在哪儿干的。四格，直接 `@` 与团队成员
 * 走**同一个**组件——两边各画一份的下场就是这次要修的毛病本身（团队那一边少了整段身份）。
 *
 * 从 `AssistantTurn` 里分出来是圈复杂度逼出来的（那个函数已到上限），但这条线本来就该在：
 * 段头只认这六个值，它不需要知道有多少行、有没有产物、这一轮跑了多久。
 */
function TurnHead(props: {
  owner: TurnOwner;
  state: TurnState;
  showState?: boolean;
  speaker: string | undefined;
  member: string | undefined;
  provider: 'codex' | 'claude' | 'gemini' | 'antigravity' | undefined;
  project: string | undefined;
}) {
  const { owner, state, speaker, member, provider, project } = props;
  return (
    <header className={styles.head} data-assistant-head="true">
      <span
        className={cx(styles.avatar, speaker !== undefined && styles.externalAvatar)}
        data-assistant-avatar="true"
        {...(provider === undefined ? {} : { 'data-provider': provider })}
      >
        <TurnFace speaker={speaker} provider={provider} />
      </span>
      <div className={styles.meta}>
        {/*
         * **名字答"团里的哪个位置"，副名答"跑在谁身上"。**
         *
         * 两格分开是因为它们是两个问题：同一个 Agent 产品上可以同时跑着两位成员，
         * 只留产品名，那两段在屏幕上就是同一个人。成员名缺席（`@` 出来的那条路）时
         * 副名整个不摆——产品名此刻已经在主名那一格上，摆两遍等于重复一次。
         */}
        <span className={styles.name} data-assistant-name="true">
          {member ?? speaker ?? BRAND_NAME}
        </span>
        {owner !== 'member' || speaker === undefined ? null : (
          <span className={styles.via} data-turn-via={speaker}>
            {speaker}
          </span>
        )}
        <div className={styles.statusLine} data-assistant-status-line="true">
          {/*
           * **一枚带圆点的胶囊**：形状与文字各说一遍，色最后说一遍。
           * 四处（段根、摆不摆、字、色）读的是同一个 `state`，分开判会漏档——
           * 「团长在等成员」此前正是漏在主 Agent 那一支的缺省里，屏幕上写着「已完成」。
           *
           * **色不在这里**：胶囊上写的是与段根同名同值的 `data-turn-state`，八档色由
           * `app-transcript.module.css` 按这个值挑（`rules/frontend-theming.md` 方式 B）。
           * 此前它是组件用 `style` 注进 `--tone` 的——那是那份样式表进过避让清单留下的
           * 权宜之计，不是设计。
           *
           * `settled` 那一档**整个不渲染**：理由见 {@link TURN_LABELS}。
           */}
          {state === 'settled' || props.showState === false ? null : (
            <span className={styles.turnState} data-turn-state={state}>
              <i aria-hidden="true" />
              {TURN_LABELS[state]}
            </span>
          )}
        </div>
      </div>
      {/*
       * **在哪个目录里干的。** 外部那一位跑在本机自己的进程里，它改的是那个目录下的
       * 文件——不说出来，用户看完这段话仍然不知道刚才动了哪儿。拿不到就不摆
       * （非 Git 目录、历史回放、宿主还没答上来都可能没有），不编一个。
       */}
      {project === undefined ? null : (
        <span className={styles.externalWhere} data-external-where={project}>
          {project}
        </span>
      )}
    </header>
  );
}

function AssistantTurn(props: {
  /** 各位成员被摘下来的执行流，名册卡按成员名取（D10）。 */
  memberTurns?: ReadonlyMap<string, MemberTurn> | undefined;
  /** 整条转录里有主的工作项，黑板留言区据此去重（D13）。 */
  ownedWorkItems?: ReadonlySet<string> | undefined;
  externalTurnActions?: ((instructionId: string) => ReactNode) | undefined;
  externalExecution?: ExternalExecutionLookup | undefined;
  rows: readonly GuiRow[];
  today: number;
  phase: UiSession['phase'];
  pendingIds: readonly string[];
  outcomes: UiSession['requestOutcomes'];
  board: TeamBoardData;
  onOpenLibrary?: (() => void) | undefined;
  onOpenArtifact?: ((id: string) => void) | undefined;
  onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  sidePreviewId?: string | undefined;
  onCloseSidePreview?: (() => void) | undefined;
  historicalDurationMs?: number | undefined;
  historicalFinishedAt?: number | undefined;
  historicalArtifacts?: readonly GuiRow[] | undefined;
  subagentLog?: SubagentLogPort | undefined;
}) {
  const textRows = props.rows.filter((row) => row.kind === 'text');
  const text = () => textRows.map((row) => row.text ?? '').join('\n');
  const copyId = textRows[0]?.id ?? props.rows[0]?.id;
  const state = turnStateOf(props.rows, props.phase);
  const settlementRow = props.rows.find((row) => row.durationMs !== undefined);
  const durationMs = settlementRow?.durationMs ?? props.historicalDurationMs;
  const finishedAt = settlementRow?.at ?? props.historicalFinishedAt;
  const liveArtifacts = props.rows.filter((row) => row.kind === 'artifact');
  const liveArtifactIds = new Set(liveArtifacts.map((row) => row.id));
  /*
   * 两路合流：实时那一路已经折过一次，历史那一路是从资料库按 `runId` 直接挂上来的
   * （`artifactRowsByBlockOf`），一次都没折过。棚层这一折两路都盖得住。
   */
  const artifacts = shelfArtifacts([
    ...liveArtifacts,
    ...(props.historicalArtifacts ?? []).filter((row) => !liveArtifactIds.has(row.id)),
  ]);
  const speaker = props.rows.find((row) => row.speaker !== undefined)?.speaker;
  const runId = props.rows.find((row) => row.speaker !== undefined)?.runId;
  const meta = speaker === undefined ? undefined : props.externalExecution?.(runId ?? '');
  /*
   * **这一段的主人**，三档互斥。
   *
   * `speaker` 只答得出"这一段是另一个进程跑出来的"；是不是**某位成员**在跑，只有任务
   * 那一侧知道（`origin: 'member'` 与随任务存下的成员名）。少了这一档，团长的协调动作与
   * 成员的执行动作在转录里长得一模一样——实测团长会话里 9195 条成员执行帧，每一条只
   * 说得出 `agent: "Claude Code"`。
   */
  const owner = ownerOf(speaker, meta?.member);
  const processRows = completedProcessRowsOf(
    props.rows,
    state,
    durationMs,
    props.pendingIds,
    props.outcomes ?? {},
  );
  const summarized = processRows.length > 0;
  const contentRows = summarized ? props.rows.filter((row) => !isProcessRow(row)) : props.rows;
  const surfaceView: SurfaceView = {
    replying: REPLYING_STATES.has(state),
    pendingIds: props.pendingIds,
    outcomes: props.outcomes ?? {},
    board: props.board,
    ...(props.memberTurns === undefined ? {} : { memberTurns: props.memberTurns }),
    ownedWorkItems: props.ownedWorkItems ?? new Set<string>(),
    ...(props.onOpenLibrary === undefined ? {} : { onOpenLibrary: props.onOpenLibrary }),
    ...(props.onOpenArtifact === undefined ? {} : { onOpenArtifact: props.onOpenArtifact }),
    ...(props.subagentLog === undefined ? {} : { subagentLog: props.subagentLog }),
  };
  return (
    <article
      className={cx(styles.assistant, speaker !== undefined && styles.externalTurn)}
      data-role="assistant"
      data-outline-target={props.rows[0]?.id}
      data-turn-owner={owner}
      data-turn-state={state}
      {...(speaker === undefined ? {} : { 'data-external-turn': speaker })}
      {...(meta?.member === undefined ? {} : { 'data-member-turn': meta.member })}
      {...(state === 'settled' ? {} : { 'data-external-state': state })}
    >
      <TurnHead
        owner={owner}
        state={state}
        speaker={speaker}
        member={meta?.member}
        provider={meta?.provider}
        project={meta?.project}
        showState={!summarized}
      />
      <div className={styles.body} data-assistant-body="true">
        {summarized ? (
          <TurnProcessSummary count={processRows.length} durationMs={durationMs}>
            {assistantSurface(processRows, surfaceView)}
          </TurnProcessSummary>
        ) : null}
        {assistantSurface(contentRows, surfaceView)}
        {/*
         * **等了多久。** 取的是 `run.finished` 的 `usage.wallMs`——**整次运行的墙钟**，
         * 从 agent 开跑到收场，**含工具执行时间**；那正是用户实际等的那段。改成
         * "模型请求的墙钟"会让一次跑了两分钟工具的运行显示成三秒，而屏幕上毫无破绽。
         *
         * 没有就不摆：历史回放的收场帧带的是投影现编的 0（`session/replay.ts`），
         * 投影那一层已经把它拦下了。
         */}
        {artifacts.length === 0 ? null : (
          <section
            className={styles.turnArtifacts}
            data-turn-artifacts="true"
            data-turn-artifact-count={String(
              artifacts.filter((row) => row.overflow === undefined).length,
            )}
            aria-label="本轮产物"
          >
            <ArtifactShelf
              rows={artifacts}
              onOpenLibrary={props.onOpenLibrary}
              onOpenArtifact={props.onOpenArtifact}
              onRetrieve={props.onRetrieve}
              sidePreviewId={props.sidePreviewId}
              onCloseSidePreview={props.onCloseSidePreview}
            />
          </section>
        )}
      </div>
      {copyId === undefined && durationMs === undefined && finishedAt === undefined ? null : (
        <div className={styles.actions} data-row-actions="true">
          {copyId === undefined ? null : (
            <MessageCopyButton
              text={text}
              label="复制这条回复"
              copiedLabel="已复制这条回复"
              marker={{ 'data-copy-row': copyId }}
            />
          )}
          {props.rows.some((row) => row.speaker)
            ? props.externalTurnActions?.(props.rows.find((row) => row.speaker)?.runId ?? '')
            : null}
          {durationMs === undefined || summarized ? null : (
            <span className={styles.duration} data-assistant-duration={String(durationMs)}>
              {durationTextOf(durationMs)}
            </span>
          )}
          {finishedAt === undefined ? null : (
            <time
              className={styles.assistantAt}
              data-assistant-at={String(finishedAt)}
              dateTime={new Date(finishedAt).toISOString()}
            >
              {timeTextOf(finishedAt, props.today)}
            </time>
          )}
        </div>
      )}
    </article>
  );
}

/**
 * 助手这一轮的表面。**一趟走完，顺序就是行到达的顺序。**
 *
 * 此前是两趟：先铺完非 request 的行，再把没挂上工具的请求**一律追加到最后**。
 * 于是一次提问出现在第 5 帧、模型第 6 帧接着说话，屏幕上却是那句话在上、提问框
 * 在下；用户答完之后它仍钉在末尾，后面每一条新消息都被推到它上方。用户看到的是
 * "这个表单卡住不走了"，而真正发生的是它从来就没有位置。
 */
/**
 * 画这一段表面要用到的全部外部依赖。**提成命名类型**是因为它现在要原样再递一层：
 * 名册卡里那条导轨画的是同一批行，画法由 `groupNode` 把这份上下文递回
 * `assistantSurface` 得到（见那里的说明）。
 */
interface SurfaceView {
  /** 这一轮还没收场（理由见 `REPLYING_STATES`）。 */
  replying: boolean;
  pendingIds: readonly string[];
  outcomes: NonNullable<UiSession['requestOutcomes']>;
  board: TeamBoardData;
  memberTurns?: ReadonlyMap<string, MemberTurn> | undefined;
  ownedWorkItems: ReadonlySet<string>;
  /**
   * 这一批行**没有段尾的产物棚**（名册卡里那条导轨就是）。
   *
   * 置起来之后产物行由导轨自己画——否则它们两条路都落不着，屏幕上凭空少一批文件。
   */
  shelfless?: boolean | undefined;
  onOpenLibrary?: (() => void) | undefined;
  onOpenArtifact?: ((id: string) => void) | undefined;
  subagentLog?: SubagentLogPort | undefined;
}

function assistantSurface(rows: readonly GuiRow[], view: SurfaceView): readonly ReactNode[] {
  const ctx = { pendingIds: view.pendingIds, outcomes: view.outcomes };
  /*
   * **派出成功的那张工具卡先撤下来**，子代理卡接手说这件事（`dispatchToolIds`）。
   *
   * 撤在算 `nested` 之前：那一步要的是"宿主行真的在屏幕上"，拿撤掉之前的行去算，
   * 挂在它上面的审批会被判成有落点、随后连同宿主一起消失。
   */
  const dispatched = dispatchToolIds(rows);
  const kept = rows.filter((row) => !dispatched.has(row.id));
  const nodes: ReactNode[] = [];
  const shown = kept.filter((row) => !isDurationOnly(row));
  for (const entry of groupMembers(mergeNotices(shown))) {
    if (Array.isArray(entry)) {
      nodes.push(groupNode(entry as readonly GuiRow[], view));
      continue;
    }
    const row = entry as GuiRow;
    if (row.kind === 'artifact') {
      /*
       * **产物行由段级的棚子画**（`AssistantTurn` 收集之后交给 `ArtifactShelf`），
       * 所以这里跳过——**除非这一段根本不会成为一个段**。
       *
       * 成员的执行流被摘进名册卡之后正是这一档：它不再有段尾的棚子，而这里又跳过，
       * 于是成员产出的每一个文件在屏幕上彻底消失，且没有任何一处报错
       * （独立评审实测：同一份帧，走合并路径时文件名全 DOM 检索不到）。
       * 那是 §5.2 点名的"静悄悄少显示"。
       */
      if (view.shelfless !== true) {
        continue;
      }
      nodes.push(<AssistantBodyRow key={row.id} row={row} onOpenLibrary={view.onOpenLibrary} />);
      continue;
    }
    if (row.kind === 'request') {
      nodes.push(<RequestCard key={row.id} row={projectRequestRow(row, ctx)} />);
      continue;
    }
    nodes.push(
      <AssistantBodyRow
        key={row.id}
        row={row}
        replying={view.replying}
        onOpenLibrary={view.onOpenLibrary}
        subagentLog={view.subagentLog}
      ></AssistantBodyRow>,
    );
  }
  return nodes;
}

/** 成段的行画成一次派活的黑板（连着的成员行）。 */
function groupNode(rows: readonly GuiRow[], view: SurfaceView): ReactNode {
  const key = rows[0]?.id ?? 'group';
  return (
    <TeamBoard
      key={key}
      rows={rows}
      board={view.board}
      {...(view.memberTurns === undefined ? {} : { memberTurns: view.memberTurns })}
      ownedWorkItems={view.ownedWorkItems}
      /*
       * **导轨的行怎么画，由这里递过去**：名册卡摆的是同一批行，画法必须与转录里
       * 那一段逐像素相同（`rules/ux-design-principles.md` §4.2：同一类东西用同一套
       * 视觉语言）。递函数而不是让 `TeamBoard` 自己 import：那会绕成一个环
       * （`AppTranscript` → `TeamBoard` → `AppTranscript`）。
       *
       * 递归到自己是安全的：成员段里没有 `kind: 'member'` 的行——那是团长段才有的。
       */
      renderTrail={(trail) => assistantSurface(trail, { ...view, shelfless: true })}
    />
  );
}

/*
 * `member` 不在里面：成员行走 `TeamBoard`（一次派活一张卡，名册 + 黑板）。走到这里的
 * 成员行是漏网的，画成一张孤零零的过程卡只会让同一队人在屏幕上出现两次。
 */
const PROCESS_KINDS = new Set(['think', 'tool', 'subagent']);
const TURN_PROCESS_KINDS = new Set(['think', 'tool', 'subagent', 'member']);

/**
 * 这一行算不算「过程」（轮次收场后收进过程摘要）。命名空间插件的转录卡（键控清单卡一类）
 * 与工具卡同属过程；只喂活动面板的描述符根本不上屏，不在此列。
 */
function isProcessRow(row: GuiRow): boolean {
  return (
    TURN_PROCESS_KINDS.has(row.kind) ||
    (row.kind === 'view' && row.pluginOwner !== undefined && row.view?.placement !== 'activity')
  );
}

/** 过程还在走：未冻结的过程行，或插件卡上仍有未终结的条目标记。 */
function isActiveProcess(row: GuiRow): boolean {
  if (row.kind === 'view') {
    return (row.view?.blocks ?? []).some(
      (block) => block.kind === 'items' && hasUnsettledMark(block.items),
    );
  }
  return row.frozen === false;
}

/**
 * 只有能确认成功、没有在飞过程、也没有待处理请求的轮次才能收进“已完成”。
 * `settled` 本身只表示不在运行，不能证明成功；本机轮次还必须有真实墙钟且没有运行错误。
 */
function completedProcessRowsOf(
  rows: readonly GuiRow[],
  state: TurnState,
  durationMs: number | undefined,
  pendingIds: readonly string[],
  outcomes: NonNullable<UiSession['requestOutcomes']>,
): readonly GuiRow[] {
  const hasRunError = rows.some((row) => row.kind === 'notice' && row.status === 'error');
  const completed =
    state === 'completed' || (state === 'settled' && durationMs !== undefined && !hasRunError);
  if (!completed) {
    return [];
  }
  const unresolved = rows.some(
    (row) =>
      row.kind === 'request' &&
      (pendingIds.includes(row.id) || (row.frozen === false && outcomes[row.id] === undefined)),
  );
  const active = rows.some((row) => isProcessRow(row) && isActiveProcess(row));
  if (unresolved || active) {
    return [];
  }
  return rows.filter(isProcessRow);
}

/**
 * **这一轮还没收场**的那几种状态。
 *
 * 等人确认、等子代理、等成员回来都算：它们回来之后模型还要接着说。在这几档之间来回
 * 切的时候，这个判断保持不变——判据要是在它们之间翻转，已定稿的那几段就会在「上色」与
 * 「不上色」之间来回跳，那正是要修的闪烁。
 */
const REPLYING_STATES: ReadonlySet<TurnState> = new Set([
  'thinking',
  'awaiting-subagent',
  'awaiting-member',
  'needs-input',
  'running',
]);

/**
 * `memo` 过：一行过程卡里是 antd 的标签、按钮与头像，历史里每一张都随每一帧重画是
 * 白做。行对象只在它自己变了时才换（reducer 只替换被改的那一行），其余入参都已身份稳定。
 */
const AssistantBodyRow = memo(function AssistantBodyRow(props: {
  row: GuiRow;
  replying?: boolean | undefined;
  children?: ReactNode;
  onOpenLibrary?: (() => void) | undefined;
  subagentLog?: SubagentLogPort | undefined;
}) {
  if (props.row.kind === 'text') {
    return <AssistantText row={props.row} replying={props.replying === true} />;
  }
  if (PROCESS_KINDS.has(props.row.kind)) {
    return (
      <ProcessCard
        row={props.row}
        onOpenLibrary={props.onOpenLibrary}
        subagentLog={props.subagentLog}
      >
        {props.children}
      </ProcessCard>
    );
  }
  /*
   * **报错与提示要说出来。** 此前这里返回 `null`，于是 agent 炸了、模型降级了、
   * 用量被补零了，屏幕上一个字都没有——用户分不清是跑完了、卡住了，还是炸了。
   *
   * 没有正文的那些（`run.started` 一类）在 `rowHasSurface` 那一层就滤掉了，
   * 走不到这里。
   */
  if (props.row.kind === 'artifact') {
    return <ArtifactRow row={props.row} onOpenLibrary={props.onOpenLibrary} />;
  }
  /*
   * **自己带了呈现描述的行，照着画。**
   *
   * 这是 app 对"运行时装进来一个我不认识的插件"唯一的答复：描述是数据不是代码
   * （没有回调、没有原始 HTML，图标与色调在读取那一步就降级到闭集里了），渲染器
   * 只按块的种类选 DOM，一个字节的外来 JS 都不跑。
   */
  if (props.row.view !== undefined) {
    return <PluginViewCard row={props.row} view={props.row.view} />;
  }
  /*
   * **兜底是一行提示，不是 `null`。**
   *
   * 这里此前是 `return null`：任何新长出来的 `kind` 走到这里就静默消失——没有报错、
   * 没有痕迹，屏幕上少一块内容而谁都不知道。而这份文件的分派链每加一档都要动它，
   * 也就是说"忘了加一档"是常态而不是意外。退回提示行至少让那一行说得出自己是什么。
   */
  return <NoticeRow row={props.row} />;
});

/**
 * 一条提示或一次报错。
 *
 * 用 antd 的 `Alert`：级别（`error` / `warn` / `info`）本来就该长得不一样，
 * 而这套映射由主题 Provider 管，不必在这里自己画一套颜色。
 */
function NoticeRow(props: { row: GuiRow }) {
  const text = props.row.text ?? props.row.preview ?? '';
  const repeats = props.row.repeats ?? 1;
  const times = repeats > 1 ? `（共 ${String(repeats)} 次）` : '';
  const attrs = {
    'data-row': props.row.kind,
    'data-notice-code': props.row.name,
    'data-notice-level': props.row.status,
    'data-notice-count': String(repeats),
    // 排障时码比文案有用（下面 Alert 那支自己的注释这么说）：码得抄得走，桌面壳整页禁选。
    'data-selectable': true,
    /*
     * **占一块还是占一行**，用我们自己的词说出来。
     *
     * 用例此前断言 antd 的内部类名（`className` 含不含 `ant-alert`）——那既是
     * 表现层断言，也会在 antd 改类名的那天集体变红，而那时行为一个字没变。
     */
    'data-notice-shape': props.row.status === 'error' ? 'block' : 'line',
    // 级别决定色调：warn 是暖色，info 走中性（一屏黄块会让人学会无视整类提示）。
    'data-tone': noticeToneOf(props.row.status),
  };
  /*
   * **失败占一块，提示占一行。**
   *
   * 两者都做成大块的下场实测过：一次网络抖动的几条重试提示把整屏正文挤没了，
   * 而用户随即学会了一起无视——真出事那次也一并被无视。
   */
  if (props.row.status === 'error') {
    return (
      <Alert
        type="error"
        showIcon
        className={styles.notice ?? ''}
        {...attrs}
        // 次数在这一支也要写出来：连着炸了三次和炸了一次是两回事，
        // 而合并之后只剩最后那一条正文。
        title={`${text}${times}`}
        // 排障时码比文案有用：文案会改，码是拿去搜的那个。
        {...(props.row.name === undefined ? {} : { description: props.row.name })}
      />
    );
  }
  return (
    <div className={styles.noticeLine} {...attrs}>
      <span className={styles.noticeIcon} aria-hidden="true">
        <Warning size={13} />
      </span>
      <span className={styles.noticeText}>
        {text}
        {times}
      </span>
      {props.row.name === undefined ? null : (
        <span className={styles.noticeCode}>{props.row.name}</span>
      )}
    </div>
  );
}

function AssistantText(props: { row: GuiRow; replying: boolean }) {
  const row = props.row;
  const live = !row.frozen;
  /*
   * **上色等整轮收场，不等这一段定稿。**
   *
   * 一轮回复里正文常被工具调用切成几段。按段判的话，前一段一收到 `message.end` 就从
   * 流式切到静态：整块代码卸载重挂，先以纯文本出现、一拍之后再上色——而模型此刻还在
   * 往下说。用户原话：「模型还在回复消息的时候 codeblock 不要高亮，否则会闪烁。」
   * 整轮收场时各段一起上色一次，跳在用户本来就在等的那个节点上（`MarkdownBody` 上
   * 那条裁决说的正是这个节点）。光标只跟着真正还在写的那一段。
   */
  const streaming = live || props.replying;
  return (
    <div
      className={styles.md}
      data-row={row.kind}
      data-role="assistant"
      data-call-id={row.callId}
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
      data-md="true"
      data-selectable
      data-stream={live ? 'live' : 'static'}
      // 上色推迟到整轮收场（见上）。机检钩子：判据落在这一层，不必等高亮真的发生。
      data-md-highlight={streaming ? 'deferred' : 'ready'}
    >
      <MarkdownBody text={row.text ?? ''} live={streaming} animating={live && Boolean(row.text)} />
    </div>
  );
}

/**
 * 还有没有子代理在飞。
 *
 * 判据是**行**，不是相位：相位说的是"那次运行"，而子代理跑在别处，父运行早早
 * 就收尾了。拿相位去表达它试过一次，代价是会话被卡死——`submit` 的门闩就挂在
 * 相位上（见 `topos-host` 的 `session-not-stranded.test.ts`）。
 *
 * `applySubagent` 在 `subagent.started` 时把行标成 `running`，收到报告才改终态；
 * 所以"有没有还在转的子代理行"就是这个问题的完整答案。
 */
function subagentFlying(rows: readonly GuiRow[]): boolean {
  return rows.some((row) => row.kind === 'subagent' && row.status === 'running');
}

/**
 * 这一段的**主人**：`host`（本产品自己的 agent）/ `member`（团队里那位成员）/
 * `external`（用户亲手 `@` 出来的那一位）。
 *
 * **三档互斥，且这个函数是唯一的判处**：`speaker` 只分得出前一档与后两档，
 * 「是不是某位成员在跑」只有任务那一侧知道。分成两处各判一次，其中一处迟早会把一位
 * 成员当成一次 `@`——而团长与成员分不分得开，正是团队这一屏唯一要回答的问题。
 */
function ownerOf(speaker: string | undefined, member: string | undefined): TurnOwner {
  if (speaker === undefined) {
    return 'host';
  }
  return member === undefined ? 'external' : 'member';
}

type TurnOwner = 'host' | 'member' | 'external';

/**
 * 一位成员**还在跑**。与 {@link subagentFlying} 分开：成员是团里的长期身份，子代理是
 * 一次性的上下文防火墙——把两者并成"派出去的人"，屏幕上就再也说不出团长在等的是哪一种。
 */
function memberFlying(rows: readonly GuiRow[]): boolean {
  return rows.some((row) => row.kind === 'member' && row.status === 'running');
}

/**
 * 这一轮此刻是什么状态。**闭集，且是判据的唯一出处**——段根的 `data-turn-state`、
 * 胶囊摆不摆、胶囊上的字与色，四处读的都是这一个返回值。
 *
 * 此前它是两处：外部那一位走 `externalExecutionOf`（一枚带圆点的胶囊），主 Agent 走
 * `assistantStatus`（一行灰字）。同一个屏幕上两种说法，而**漏档只会漏在被遗忘的那一处**
 * ——「团长在等成员」这一档此前就落在主 Agent 那一支的缺省里，屏幕上写的是「已完成」，
 * 而它一件事都没办完。
 *
 * ## 为什么外部那几档排在最前
 *
 * `speaker` 有值即"这一段是另一个进程跑出来的"，那时会话相位说的是**团长**到哪一步了，
 * 与这一段无关。先判它，才不会让团长的相位去盖一位成员的终态。
 *
 * ## 为什么成员排在子代理前面
 *
 * 两者都在跑时哪一句都成立，取成员：它是团里的具名身份、活得比这一轮长，而子代理匿名、
 * 随轮次散。让更耐久的那件事说话。
 */
type TurnState =
  | 'thinking'
  | 'awaiting-subagent'
  | 'awaiting-member'
  | 'needs-input'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'settled';

function turnStateOf(rows: readonly GuiRow[], phase: UiSession['phase']): TurnState {
  const foreign = rows.find((item) => item.speaker !== undefined);
  if (foreign !== undefined) {
    if (foreign.status === 'failed') {
      return 'failed';
    }
    if (foreign.status === 'cancelled' || foreign.status === 'interrupted') {
      return 'cancelled';
    }
    return foreign.frozen ? 'completed' : 'running';
  }
  // 派出去的人还没回来，这一轮就没完——哪怕主 Agent 这边已经没事干了。
  const idleOrBusy = phase === 'idle' || phase === 'running' || phase === 'queued';
  if (idleOrBusy && memberFlying(rows)) {
    return 'awaiting-member';
  }
  if (idleOrBusy && subagentFlying(rows)) {
    return 'awaiting-subagent';
  }
  if (phase === 'running' || phase === 'queued') {
    return 'thinking';
  }
  if (phase === 'needs-input') {
    return 'needs-input';
  }
  return phase === 'error' ? 'failed' : 'settled';
}

/**
 * 每一档上摆的那句话。**`settled` 不在这张表里，这是类型层面的裁决**：
 * 主 Agent 收场那一档**什么都不摆**。
 *
 * 三条理由，缺一条都会保留它：① 一屏十几轮历史每一轮都是"已完成"，这一格不区分任何
 * 两轮，信息量恒为零；② 这一轮收没收场段尾已经说过——耗时与时刻两格只有收场那一轮才摆；
 * ③ 外部那一位摆它有不可替代的理由（**那是另一个进程**，"它收场了没有"用户问不到别处），
 * 主 Agent 就在眼前。所以"与外部一致"落在**视觉语言**上而不是摆法上。
 *
 * **色不在这张表旁边**：它按 `data-turn-state` 挑在 `app-transcript.module.css` 里
 * （颜色属于样式表）。这里导出，是为了让那份用例拿到**闭集的键**去核对样式表一档不
 * 少——两处分别维护一张状态表正是这次要修的毛病本身；**色只是第二遍**，形状（圆点）
 * 与文字各说一遍在前。
 */
export const TURN_LABELS: Readonly<Record<Exclude<TurnState, 'settled'>, string>> = {
  thinking: '思考中',
  'awaiting-subagent': '子代理运行中',
  'awaiting-member': '等待成员',
  'needs-input': '待确认',
  running: '执行中',
  completed: '已完成',
  failed: '执行失败',
  cancelled: '已停止',
};

function mentionFileOpener(
  props: {
    library?: readonly LibraryRow[];
    onOpenFile?: (id: string) => void;
    onRetrieve?: (id: string) => Promise<RetrievedPayload | undefined>;
    onExplain?: (id: string) => Promise<ArtifactExplanation | undefined>;
  },
  index: LibraryIndex,
  setPreview: (value: (RetrievedPayload & { id: string; name: string }) | null) => void,
  setExplained: (value: ArtifactExplanation | null) => void,
): ((id: string) => void) | undefined {
  if (
    props.onOpenFile === undefined &&
    props.onRetrieve === undefined &&
    props.onExplain === undefined
  ) {
    return undefined;
  }
  return (id: string) => {
    /*
     * **同一份内容只开一处。**
     *
     * 这里从前先 `onOpenFile?.(id)`（工作区级那份预览）**再**自己 `openLibraryRow`
     * 到转录本地那份——两套互不知情的状态同时立起来，用户点一次得到两块一模一样的
     * 面板；而栅格靠本地那份的 `data-preview-open` 换档，关掉其中一份另一份还立着，
     * 转录列宽就再也收不回去。
     *
     * 宿主给了 `onOpenFile` 就整条交给它（它自己既开预览也接解释，见
     * `use-workspace-navigation.ts` 的 `openArtifactRow`）；本地那份**只在没有它时兜底**。
     */
    if (props.onOpenFile !== undefined) {
      props.onOpenFile(id);
      return;
    }
    if (props.onRetrieve === undefined && props.onExplain === undefined) {
      return;
    }
    void openLibraryRow(libraryItemOf(id, index), props, setPreview, setExplained);
  };
}
