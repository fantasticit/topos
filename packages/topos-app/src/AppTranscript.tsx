/* eslint-disable max-lines -- 转录行按严格时序共同投影，暂不跨文件拆散。 */
import { Alert, Button } from 'antd';
import { Copy, FileText, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import type { UiSession } from './app-state.js';
import { ActivityGroup } from './ActivityGroup.js';
import { MarkdownBody } from './MarkdownBody.js';
import { noticeToneOf } from './agent-identity.js';
// 时刻与耗时的说法**全应用只有一份**——理由见 `moment-text.ts`。
import { durationTextOf, timeTextOf } from './moment-text.js';
import type { ArtifactExplanation } from './library-explain.js';
import type { LibraryRow } from './live-state.js';
import { sessionArtifactsOf } from './session-files.js';
import {
  ExplainOverlay,
  openLibraryRow,
  PreviewOverlay,
  type RetrievedPayload,
} from './AppLibrary.js';
import { PresentationCard } from './PresentationCard.js';
import { ProcessCard } from './ProcessCard.js';
import { isDoneStatus } from './process-names.js';
import { RequestCard } from './RequestCard.js';
import { TaskListCard } from './TaskListCard.js';
import { TeamBoard } from './TeamBoard.js';
import {
  dispatchToolIds,
  groupMembers,
  groupTasks,
  isDurationOnly,
  mergeNotices,
  nestedRequestIds,
} from './transcript-groups.js';
import { emptyBoard, type TeamBoardData } from './team-board-data.js';
import { UserMessage } from './UserMessage.js';
import {
  formatBytes,
  groupTurns,
  projectRequestRow,
  surfaceRows,
  windowRows,
  type GuiRow,
  type TranscriptState,
} from './transcript-model.js';
import styles from './app-transcript.module.css';
import { BRAND_NAME } from './brand.js';
import brandMark from './assets/xiangwai-white-background-mark.png';
import { CollaborationLauncher, CollaborationPanel } from './CollaborationPanel.js';
import type { CollaborationPort } from './use-collaboration.js';

/**
 * 一屏最多渲染多少行。
 *
 * 五十行太少——一次带十来个工具调用的 turn 就能超过它，而重连回放整份日志更是
 * 必然。这个数是**渲染成本的上限**，不是"用户能看到多少历史"：真要往回翻更远，
 * 该做的是分页（`visibleRows` 就是给那件事留的），不是把窗口调大。
 */
const TRANSCRIPT_WINDOW = 400;
const COLLABORATION_WIDTH_DEFAULT = 384;
const COLLABORATION_WIDTH_MIN = 320;
const COLLABORATION_WIDTH_MAX = 720;
const CONVERSATION_WIDTH_MIN = 320;
const RESIZE_HANDLE_WIDTH = 8;
const RESIZE_KEY_STEP = 24;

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

export function TranscriptPane(props: {
  transcript: TranscriptState;
  session: UiSession | undefined;
  library?: readonly LibraryRow[];
  onOpenLibrary?: () => void;
  onOpenFile?: (id: string) => void;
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
  collaboration?: CollaborationPort | undefined;
  collaborationOpen?: boolean;
  onCollaborationOpenChange?: (open: boolean) => void;
}) {
  const [preview, setPreview] = useState<(RetrievedPayload & { id: string; name: string }) | null>(
    null,
  );
  const [mountedAt] = useState(() => Date.now());
  const today = props.today ?? mountedAt;
  const [explained, setExplained] = useState<ArtifactExplanation | null>(null);
  const [localCollaborationOpen, setLocalCollaborationOpen] = useState(false);
  const [collaborationWidth, setCollaborationWidth] = useState(COLLABORATION_WIDTH_DEFAULT);
  const transcriptLayoutRef = useRef<HTMLElement>(null);
  const resizeStartRef = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const collaborationOpen = props.collaborationOpen ?? localCollaborationOpen;
  const setCollaborationOpen = props.onCollaborationOpenChange ?? setLocalCollaborationOpen;
  const collaborationLauncherRef = useRef<HTMLButtonElement>(null);
  const closeCollaboration = () => {
    setCollaborationOpen(false);
    requestAnimationFrame(() => collaborationLauncherRef.current?.focus());
  };
  const maximumCollaborationWidth = () => {
    const layoutWidth = transcriptLayoutRef.current?.clientWidth ?? 0;
    if (layoutWidth === 0) {
      return COLLABORATION_WIDTH_MAX;
    }
    return Math.max(
      COLLABORATION_WIDTH_MIN,
      Math.min(COLLABORATION_WIDTH_MAX, layoutWidth - CONVERSATION_WIDTH_MIN - RESIZE_HANDLE_WIDTH),
    );
  };
  const resizeCollaborationTo = (width: number) => {
    setCollaborationWidth(
      Math.max(COLLABORATION_WIDTH_MIN, Math.min(maximumCollaborationWidth(), width)),
    );
  };
  useEffect(() => {
    const setVisible = props.collaboration?.setVisible;
    setVisible?.(collaborationOpen && preview === null);
    return () => setVisible?.(false);
  }, [collaborationOpen, preview, props.collaboration?.setVisible]);
  useEffect(() => {
    const layout = transcriptLayoutRef.current;
    if (layout === null || !collaborationOpen || preview !== null) {
      return;
    }
    const clampWidth = () => {
      if (layout.clientWidth === 0) {
        return;
      }
      const maximum = Math.max(
        COLLABORATION_WIDTH_MIN,
        Math.min(
          COLLABORATION_WIDTH_MAX,
          layout.clientWidth - CONVERSATION_WIDTH_MIN - RESIZE_HANDLE_WIDTH,
        ),
      );
      setCollaborationWidth((current) =>
        Math.max(COLLABORATION_WIDTH_MIN, Math.min(maximum, current)),
      );
    };
    const observer = new ResizeObserver(clampWidth);
    observer.observe(layout);
    clampWidth();
    return () => observer.disconnect();
  }, [collaborationOpen, preview]);
  const onOpenFile = mentionFileOpener(props, setPreview, setExplained);
  /*
   * **先过滤，再取末尾那一窗。**
   *
   * 从前是 `visibleRows(rows, 0, 50)`：窗口钉在开头，且截断发生在过滤之前。
   * 后果是超过五十行的对话里模型后面说的每个字都不显示（而 `ScrollToLatest`
   * 还在跟着 `lastSeq` 往下滚一片空白），被过滤掉的行还白占额度。
   */
  const surface = surfaceRows(props.transcript.rows);
  const surfaceBlocks = groupTurns(surface);
  const durationByRowId = durationRowsOf(surfaceBlocks, props.historicalDurations ?? []);
  const finishedAtByRowId = assistantValuesByRowIdOf(
    surfaceBlocks,
    props.historicalFinishedAts ?? [],
  );
  const rows = windowRows(surface, TRANSCRIPT_WINDOW);
  const blocks = groupTurns(rows);
  const phase = props.session?.phase ?? SETTLED;
  const artifacts = sessionArtifactsOf(props.library ?? [], props.session?.sessionId ?? null);
  const artifactRowsByBlock = artifactRowsByBlockOf(
    surfaceBlocks,
    props.historicalRunIds ?? [],
    artifacts,
  );
  const pendingIds = props.session?.pendingRequests.map((item) => item.id) ?? [];
  const outcomes = props.session?.requestOutcomes ?? {};
  const activeCollaborationCount =
    props.collaboration?.participants.filter((item) => item.status === 'active').length ?? 0;
  const showCollaborationLauncher =
    preview === null &&
    !collaborationOpen &&
    props.collaboration !== undefined &&
    activeCollaborationCount > 0;
  return (
    <section
      ref={transcriptLayoutRef}
      data-view="transcript"
      data-preview-open={String(preview !== null)}
      data-collaboration-open={String(collaborationOpen && preview === null)}
      data-collaboration-available={String(showCollaborationLauncher)}
      className={styles.transcriptLayout}
      style={{ '--collaboration-width': `${String(collaborationWidth)}px` } as CSSProperties}
    >
      <div className={styles.conversationPane} data-scroll-pane="true" ref={props.scrollPaneRef}>
        <div className={styles.list}>
          {blocks.map((block, index) => {
            if (block.kind === 'user') {
              return (
                <UserTurn
                  key={block.row.id}
                  row={block.row}
                  today={today}
                  {...(onOpenFile === undefined ? {} : { onOpenFile })}
                />
              );
            }
            const historicalDurationMs = block.rows
              .map((row) => durationByRowId.get(row.id))
              .find((duration) => duration !== undefined);
            const historicalFinishedAt = block.rows
              .map((row) => finishedAtByRowId.get(row.id))
              .find((at) => at !== undefined);
            return (
              <AssistantTurn
                key={block.rows[0]?.id ?? 'assistant'}
                rows={block.rows}
                today={today}
                phase={index === blocks.length - 1 ? phase : SETTLED}
                pendingIds={pendingIds}
                outcomes={outcomes}
                board={props.board ?? emptyBoard()}
                {...(historicalDurationMs === undefined ? {} : { historicalDurationMs })}
                {...(historicalFinishedAt === undefined ? {} : { historicalFinishedAt })}
                historicalArtifacts={artifactRowsByBlock.get(block.rows[0]?.id ?? '') ?? []}
                onOpenLibrary={props.onOpenLibrary}
                {...(onOpenFile === undefined ? {} : { onOpenArtifact: onOpenFile })}
              />
            );
          })}
        </div>
      </div>
      {showCollaborationLauncher && props.collaboration !== undefined ? (
        <CollaborationLauncher
          launcherRef={collaborationLauncherRef}
          count={activeCollaborationCount}
          onOpen={() => setCollaborationOpen(true)}
        />
      ) : null}
      {preview === null && collaborationOpen && props.collaboration !== undefined ? (
        <div
          className={styles.collaborationResizeHandle}
          role="separator"
          aria-label="调整 Agent 面板宽度"
          aria-orientation="vertical"
          aria-valuemin={COLLABORATION_WIDTH_MIN}
          aria-valuemax={COLLABORATION_WIDTH_MAX}
          aria-valuenow={collaborationWidth}
          tabIndex={0}
          onPointerDown={(event) => {
            resizeStartRef.current = {
              pointerId: event.pointerId,
              x: event.clientX,
              width: collaborationWidth,
            };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = resizeStartRef.current;
            if (start === null || start.pointerId !== event.pointerId) {
              return;
            }
            resizeCollaborationTo(start.width + start.x - event.clientX);
          }}
          onPointerUp={(event) => {
            if (resizeStartRef.current?.pointerId === event.pointerId) {
              resizeStartRef.current = null;
              event.currentTarget.releasePointerCapture?.(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            resizeStartRef.current = null;
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              resizeCollaborationTo(collaborationWidth + RESIZE_KEY_STEP);
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              resizeCollaborationTo(collaborationWidth - RESIZE_KEY_STEP);
            } else if (event.key === 'Home') {
              event.preventDefault();
              resizeCollaborationTo(COLLABORATION_WIDTH_MIN);
            } else if (event.key === 'End') {
              event.preventDefault();
              resizeCollaborationTo(maximumCollaborationWidth());
            }
          }}
        />
      ) : null}
      {preview === null && collaborationOpen && props.collaboration !== undefined ? (
        <div className={styles.collaborationPane}>
          <CollaborationPanel
            port={props.collaboration}
            today={today}
            onClose={closeCollaboration}
          />
        </div>
      ) : null}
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
  );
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

function artifactRowsByBlockOf(
  blocks: ReturnType<typeof groupTurns>,
  historicalRunIds: readonly (string | undefined)[],
  artifacts: readonly LibraryRow[],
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
    const rows = artifacts
      .filter((artifact) => artifact.runId === runId)
      .map(artifactRowOfLibraryItem);
    for (const row of block.rows) {
      byBlock.set(row.id, rows);
    }
  }
  return byBlock;
}

function UserTurn(props: { row: GuiRow; today: number; onOpenFile?: (id: string) => void }) {
  const row = props.row;
  return (
    <article
      className={styles.userTurn}
      data-row={row.kind}
      data-role="user"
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
          text={row.text ?? row.preview ?? ''}
          {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
        />
      </div>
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
    </article>
  );
}

function AssistantTurn(props: {
  rows: readonly GuiRow[];
  today: number;
  phase: UiSession['phase'];
  pendingIds: readonly string[];
  outcomes: UiSession['requestOutcomes'];
  board: TeamBoardData;
  onOpenLibrary?: (() => void) | undefined;
  onOpenArtifact?: ((id: string) => void) | undefined;
  historicalDurationMs?: number | undefined;
  historicalFinishedAt?: number | undefined;
  historicalArtifacts?: readonly GuiRow[] | undefined;
}) {
  const textRows = props.rows.filter((row) => row.kind === 'text');
  const text = textRows.map((row) => row.text ?? '').join('\n');
  const copyId = textRows[0]?.id ?? props.rows[0]?.id;
  const settlementRow = props.rows.find((row) => row.durationMs !== undefined);
  const durationMs = settlementRow?.durationMs ?? props.historicalDurationMs;
  const finishedAt = settlementRow?.at ?? props.historicalFinishedAt;
  const liveArtifacts = props.rows.filter((row) => row.kind === 'artifact');
  const liveArtifactIds = new Set(liveArtifacts.map((row) => row.id));
  const artifacts = [
    ...liveArtifacts,
    ...(props.historicalArtifacts ?? []).filter((row) => !liveArtifactIds.has(row.id)),
  ];
  return (
    <article className={styles.assistant} data-role="assistant">
      <header className={styles.head} data-assistant-head="true">
        <span className={styles.avatar} data-assistant-avatar="true">
          <img src={brandMark} alt="" draggable={false} />
        </span>
        <div className={styles.meta}>
          <span className={styles.name} data-assistant-name="true">
            {BRAND_NAME}
          </span>
          <div className={styles.statusLine} data-assistant-status-line="true">
            <span className={styles.status} data-assistant-status={props.phase}>
              {assistantStatus(props.phase, subagentFlying(props.rows))}
            </span>
          </div>
        </div>
      </header>
      <div className={styles.body} data-assistant-body="true">
        {assistantSurface(props.rows, {
          pendingIds: props.pendingIds,
          outcomes: props.outcomes ?? {},
          board: props.board,
          ...(props.onOpenLibrary === undefined ? {} : { onOpenLibrary: props.onOpenLibrary }),
          ...(props.onOpenArtifact === undefined ? {} : { onOpenArtifact: props.onOpenArtifact }),
        })}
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
            data-turn-artifact-count={String(artifacts.length)}
            aria-label="本轮产物"
          >
            <ArtifactShelf
              rows={artifacts}
              onOpenLibrary={props.onOpenLibrary}
              onOpenArtifact={props.onOpenArtifact}
            />
          </section>
        )}
      </div>
      {copyId === undefined && durationMs === undefined && finishedAt === undefined ? null : (
        <div className={styles.actions} data-row-actions="true">
          {copyId === undefined ? null : (
            <Button
              type="text"
              data-copy-row={copyId}
              aria-label="复制"
              icon={<Copy size={14} />}
              onClick={() => {
                void navigator.clipboard?.writeText(text);
              }}
            />
          )}
          {durationMs === undefined ? null : (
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
function assistantSurface(
  rows: readonly GuiRow[],
  view: {
    pendingIds: readonly string[];
    outcomes: NonNullable<UiSession['requestOutcomes']>;
    board: TeamBoardData;
    onOpenLibrary?: (() => void) | undefined;
    onOpenArtifact?: ((id: string) => void) | undefined;
  },
): readonly ReactNode[] {
  const ctx = { pendingIds: view.pendingIds, outcomes: view.outcomes };
  /*
   * **派出成功的那张工具卡先撤下来**，子代理卡接手说这件事（`dispatchToolIds`）。
   *
   * 撤在算 `nested` 之前：那一步要的是"宿主行真的在屏幕上"，拿撤掉之前的行去算，
   * 挂在它上面的审批会被判成有落点、随后连同宿主一起消失。
   */
  const dispatched = dispatchToolIds(rows);
  const kept = rows.filter((row) => !dispatched.has(row.id));
  const nested = nestedRequestIds(kept);
  const requests = kept.filter((row) => row.kind === 'request');
  const nodes: ReactNode[] = [];
  const shown = kept.filter((row) => !nested.has(row.id) && !isDurationOnly(row));
  let activities: GuiRow[] = [];
  const flushActivities = (): void => {
    if (activities.length === 0) {
      return;
    }
    if (activities.length === 1) {
      const [activity] = activities;
      if (activity) {
        nodes.push(
          <ProcessCard key={activity.id} row={activity} onOpenLibrary={view.onOpenLibrary} />,
        );
      }
      activities = [];
      return;
    }
    nodes.push(
      <ActivityGroup
        key={`activity-group-${activities[0]?.id ?? 'unknown'}`}
        rows={activities}
        onOpenLibrary={view.onOpenLibrary}
      />,
    );
    activities = [];
  };
  for (const entry of groupMembers(mergeNotices(groupTasks(shown)))) {
    if (Array.isArray(entry)) {
      flushActivities();
      nodes.push(groupNode(entry as readonly GuiRow[], view.board));
      continue;
    }
    const row = entry as GuiRow;
    const pinned = requests.filter(
      (request) => nested.has(request.id) && request.callId === row.callId,
    );
    if (row.kind === 'artifact') {
      continue;
    }
    if (groupableActivity(row, pinned.length)) {
      activities.push(row);
      continue;
    }
    flushActivities();
    if (row.kind === 'request') {
      nodes.push(<RequestCard key={row.id} row={projectRequestRow(row, ctx)} />);
      continue;
    }
    nodes.push(
      <AssistantBodyRow key={row.id} row={row} onOpenLibrary={view.onOpenLibrary}>
        {pinned.map((request) => (
          <RequestCard key={request.id} row={projectRequestRow(request, ctx)} />
        ))}
      </AssistantBodyRow>,
    );
  }
  flushActivities();
  return nodes;
}

const ACTIVITY_BREAK_STATUSES = new Set(['blocked', 'failed', 'interrupted', 'cancelled']);

/** 只有普通、连续、已经结束且无需用户操作的过程能进入活动片段。 */
function groupableActivity(row: GuiRow, pinnedRequestCount: number): boolean {
  return (
    (row.kind === 'think' || row.kind === 'tool') &&
    pinnedRequestCount === 0 &&
    (row.frozen || isDoneStatus(row.status)) &&
    !ACTIVITY_BREAK_STATUSES.has(row.status ?? '')
  );
}

/** 成段的行画成哪一张卡：一份任务清单，还是一次派活的黑板。 */
function groupNode(rows: readonly GuiRow[], board: TeamBoardData): ReactNode {
  const key = rows[0]?.id ?? 'group';
  if (rows[0]?.kind === 'member') {
    return <TeamBoard key={key} rows={rows} board={board} />;
  }
  return <TaskListCard key={key} rows={rows} />;
}

/*
 * `task` 与 `member` 都不在里面：任务行走 `TaskListCard`（一份清单一张卡），
 * 成员行走 `TeamBoard`（一次派活一张卡，名册 + 黑板）。走到这里的成员行是漏网的，
 * 画成一张孤零零的过程卡只会让同一队人在屏幕上出现两次。
 */
const PROCESS_KINDS = new Set(['think', 'tool', 'subagent', 'workflow']);

function AssistantBodyRow(props: {
  row: GuiRow;
  children?: ReactNode;
  onOpenLibrary?: (() => void) | undefined;
}) {
  if (props.row.kind === 'text') {
    return <AssistantText row={props.row} />;
  }
  if (PROCESS_KINDS.has(props.row.kind)) {
    return (
      <ProcessCard row={props.row} onOpenLibrary={props.onOpenLibrary}>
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
    return <PresentationCard view={props.row.view} />;
  }
  /*
   * **兜底是一行提示，不是 `null`。**
   *
   * 这里此前是 `return null`：任何新长出来的 `kind` 走到这里就静默消失——没有报错、
   * 没有痕迹，屏幕上少一块内容而谁都不知道。而这份文件的分派链每加一档都要动它，
   * 也就是说"忘了加一档"是常态而不是意外。退回提示行至少让那一行说得出自己是什么。
   */
  return <NoticeRow row={props.row} />;
}

/**
 * 一件产物。**它是转录里的一行**，位置就是它的归属：产出它的那一轮。
 *
 * 此前产物不进转录——从资料库按会话查一遍再整批挂到最后一个助手块上，于是上一轮的
 * 文件永远显示在最新一轮。协议里 `artifact.published` 一直都在（命令行早就消费了），
 * 只有这一端没接。
 */
function ArtifactShelf(props: {
  rows: readonly GuiRow[];
  onOpenLibrary?: (() => void) | undefined;
  onOpenArtifact?: ((id: string) => void) | undefined;
}) {
  return (
    <div className={styles.artifactShelf} data-artifact-shelf="true" aria-label="本轮产物">
      {props.rows.map((row) => (
        <ArtifactRow
          key={row.id}
          row={row}
          onOpenLibrary={props.onOpenLibrary}
          onOpenArtifact={props.onOpenArtifact}
        />
      ))}
    </div>
  );
}

function ArtifactRow(props: {
  row: GuiRow;
  onOpenLibrary?: (() => void) | undefined;
  onOpenArtifact?: ((id: string) => void) | undefined;
}) {
  const bytes = props.row.bytes;
  const artifactId = props.row.id.replace(/^artifact-/, '');
  return (
    <div
      role="button"
      tabIndex={0}
      className={styles.artifact ?? ''}
      data-artifact-card={artifactId}
      data-row="artifact"
      title={bytes === undefined ? props.row.name : `${props.row.name} · ${formatBytes(bytes)}`}
      onClick={() => {
        if (props.onOpenArtifact !== undefined) {
          props.onOpenArtifact(artifactId);
          return;
        }
        props.onOpenLibrary?.();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        event.preventDefault();
        if (props.onOpenArtifact !== undefined) {
          props.onOpenArtifact(artifactId);
          return;
        }
        props.onOpenLibrary?.();
      }}
    >
      <span className={styles.artifactIcon} aria-hidden="true">
        <FileText />
      </span>
      <span className={styles.artifactName}>{props.row.name}</span>
    </div>
  );
}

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
        <TriangleAlert size={13} />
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

function AssistantText(props: { row: GuiRow }) {
  const row = props.row;
  const live = !row.frozen;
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
    >
      <MarkdownBody text={row.text ?? ''} live={live} animating={live && Boolean(row.text)} />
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

function assistantStatus(phase: UiSession['phase'], flying = false): string {
  // 派出去的人还没回来，这一轮就没完——哪怕父代理这边已经没事干了。
  if (flying && (phase === 'idle' || phase === 'running' || phase === 'queued')) {
    return '子代理运行中';
  }
  if (phase === 'running' || phase === 'queued') {
    return '思考中';
  }
  if (phase === 'needs-input') {
    return '待确认';
  }
  if (phase === 'error') {
    return '失败';
  }
  return '已完成';
}

function mentionFileOpener(
  props: {
    library?: readonly LibraryRow[];
    onOpenFile?: (id: string) => void;
    onRetrieve?: (id: string) => Promise<RetrievedPayload | undefined>;
    onExplain?: (id: string) => Promise<ArtifactExplanation | undefined>;
  },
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
    props.onOpenFile?.(id);
    if (props.onRetrieve === undefined && props.onExplain === undefined) {
      return;
    }
    void openLibraryRow(libraryItemOf(id, props.library ?? []), props, setPreview, setExplained);
  };
}

function libraryItemOf(id: string, library: readonly LibraryRow[]): LibraryRow {
  const found = library.find((item) => item.id === id);
  if (found !== undefined) {
    return found;
  }
  return {
    id,
    name: id,
    kind: 'other',
    status: 'available',
    bytes: 0,
    createdAt: 0,
    mediaType: 'application/octet-stream',
    sessionId: '',
  };
}
