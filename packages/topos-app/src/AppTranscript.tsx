import { Alert, Button } from 'antd';
import { Bot, Copy, FileText, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { UiSession } from './app-state.js';
import { MarkdownBody } from './MarkdownBody.js';
import { noticeToneOf } from './agent-identity.js';
import type { ArtifactExplanation } from './library-explain.js';
import type { LibraryRow } from './live-state.js';
import { sessionArtifactsOf } from './session-files.js';
import {
  ExplainOverlay,
  openLibraryRow,
  PreviewOverlay,
  type RetrievedPayload,
} from './AppLibrary.js';
import { ProcessCard } from './ProcessCard.js';
import { RequestCard } from './RequestCard.js';
import { TaskListCard } from './TaskListCard.js';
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

/**
 * 一屏最多渲染多少行。
 *
 * 五十行太少——一次带十来个工具调用的 turn 就能超过它，而重连回放整份日志更是
 * 必然。这个数是**渲染成本的上限**，不是"用户能看到多少历史"：真要往回翻更远，
 * 该做的是分页（`visibleRows` 就是给那件事留的），不是把窗口调大。
 */
const TRANSCRIPT_WINDOW = 400;

export function TranscriptPane(props: {
  transcript: TranscriptState;
  session: UiSession | undefined;
  library?: readonly LibraryRow[];
  onOpenLibrary?: () => void;
  onOpenFile?: (id: string) => void;
  onRetrieve?: (id: string) => Promise<RetrievedPayload | undefined>;
  onExplain?: (id: string) => Promise<ArtifactExplanation | undefined>;
}) {
  const [preview, setPreview] = useState<(RetrievedPayload & { id: string; name: string }) | null>(
    null,
  );
  const [explained, setExplained] = useState<ArtifactExplanation | null>(null);
  const onOpenFile = mentionFileOpener(props, setPreview, setExplained);
  /*
   * **先过滤，再取末尾那一窗。**
   *
   * 从前是 `visibleRows(rows, 0, 50)`：窗口钉在开头，且截断发生在过滤之前。
   * 后果是超过五十行的对话里模型后面说的每个字都不显示（而 `ScrollToLatest`
   * 还在跟着 `lastSeq` 往下滚一片空白），被过滤掉的行还白占额度。
   */
  const rows = windowRows(surfaceRows(props.transcript.rows), TRANSCRIPT_WINDOW);
  const blocks = groupTurns(rows);
  const artifacts = sessionArtifactsOf(props.library ?? [], props.session?.sessionId ?? null);
  const pendingIds = props.session?.pendingRequests.map((item) => item.id) ?? [];
  const outcomes = props.session?.requestOutcomes ?? {};
  return (
    <section data-view="transcript" className={styles.list}>
      {blocks.map((block) => {
        if (block.kind === 'user') {
          return (
            <UserTurn
              key={block.row.id}
              row={block.row}
              {...(onOpenFile === undefined ? {} : { onOpenFile })}
            />
          );
        }
        return (
          <AssistantTurn
            key={block.rows[0]?.id ?? 'assistant'}
            rows={block.rows}
            phase={props.session?.phase ?? 'idle'}
            pendingIds={pendingIds}
            outcomes={outcomes}
            onOpenLibrary={props.onOpenLibrary}
          />
        );
      })}
      <SessionArtifacts count={artifacts.length} onOpenLibrary={props.onOpenLibrary} />
      {preview === null ? null : <PreviewOverlay item={preview} onClose={() => setPreview(null)} />}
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

/**
 * 会话级的产物入口。**不铺开、不挂在任何一轮上**。
 *
 * 转录里逐件产物已经由 `artifact.published` 落成行了（跟着轮次走）。但历史会话是从
 * 日志重放出来的，而日志里没有这个事件（它是 agent 事件，不是会话事件）——那种情况下
 * 唯一能证明"这个会话产出过东西"的仍是资料库。所以留一个入口，且明说它是整段会话的，
 * 不是这一轮的。
 */
function SessionArtifacts(props: { count: number; onOpenLibrary?: (() => void) | undefined }) {
  if (props.count === 0) {
    return null;
  }
  return (
    <Button
      type="text"
      className={styles.artifactAll ?? ''}
      data-artifact-all="true"
      data-artifact-count={String(props.count)}
      onClick={props.onOpenLibrary}
    >
      {`这个会话共 ${String(props.count)} 份产物`}
    </Button>
  );
}

function UserTurn(props: { row: GuiRow; onOpenFile?: (id: string) => void }) {
  const row = props.row;
  return (
    <article
      className={styles.userTurn}
      data-row={row.kind}
      data-role="user"
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
    >
      <div className={styles.userBubble}>
        <UserMessage
          text={row.text ?? row.preview ?? ''}
          {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
        />
      </div>
    </article>
  );
}

function AssistantTurn(props: {
  rows: readonly GuiRow[];
  phase: UiSession['phase'];
  pendingIds: readonly string[];
  outcomes: UiSession['requestOutcomes'];
  onOpenLibrary?: (() => void) | undefined;
}) {
  const textRows = props.rows.filter((row) => row.kind === 'text');
  const text = textRows.map((row) => row.text ?? '').join('\n');
  const copyId = textRows[0]?.id ?? props.rows[0]?.id;
  return (
    <article className={styles.assistant} data-role="assistant">
      <header className={styles.head} data-assistant-head="true">
        <span className={styles.avatar} data-assistant-avatar="true">
          <Bot size={16} />
        </span>
        <div className={styles.meta}>
          <span className={styles.name} data-assistant-name="true">
            Topos
          </span>
          <div className={styles.statusLine} data-assistant-status-line="true">
            <span className={styles.status} data-assistant-status={props.phase}>
              {assistantStatus(props.phase, subagentFlying(props.rows))}
            </span>
          </div>
        </div>
      </header>
      <div className={styles.body} data-assistant-body="true">
        {assistantSurface(props.rows, props.pendingIds, props.outcomes ?? {}, props.onOpenLibrary)}
      </div>
      {copyId === undefined ? null : (
        <div className={styles.actions} data-row-actions="true">
          <Button
            type="text"
            data-copy-row={copyId}
            aria-label="复制"
            icon={<Copy size={14} />}
            onClick={() => {
              void navigator.clipboard?.writeText(text);
            }}
          />
        </div>
      )}
    </article>
  );
}

/**
 * 连着的任务行归到**同一张**任务列表卡。
 *
 * 它们本来就是一份清单的若干项，一项一张卡摆在转录里只是把清单拆碎。
 */
function groupTasks(rows: readonly GuiRow[]): readonly (GuiRow | readonly GuiRow[])[] {
  const out: (GuiRow | GuiRow[])[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (row.kind !== 'task') {
      out.push(row);
      continue;
    }
    if (Array.isArray(last)) {
      last.push(row);
    } else {
      out.push([row]);
    }
  }
  return out;
}

/** 一条提示给人看的正文。 */
function bodyOf(row: GuiRow): string {
  return row.text ?? row.preview ?? '';
}

/**
 * 这两条能不能并成一条。
 *
 * 同码是必要条件，但**不充分**：`error` 级的两条同码提示往往是两件不同的事
 * （同一个 code 配不同的正文），并掉之后只留最后一条，第一条的正文彻底消失，
 * 屏幕上没有任何痕迹说它发生过。
 *
 * 重试那种刷屏正相反：正文只差一个次数（第 1 次 / 第 2 次），逐条画出来两条就
 * 占满整屏。所以按级别分：`error` 要一字不差才合并，其余同码即合并。
 */
function mergeable(head: GuiRow, row: GuiRow): boolean {
  if (head.name !== row.name) {
    return false;
  }
  const grave = head.status === 'error' || row.status === 'error';
  return !grave || bodyOf(head) === bodyOf(row);
}

/**
 * 连着的**同码同正文**提示合并成一条，只留最后那一条 + 一个次数。
 *
 * 一次网络抖动会连发好几条 `MODEL_RETRY`（第 1 次、第 2 次、第 3 次……）。逐条画出来
 * 的话，两条就占满整屏，正文被挤没了——实测截图就是这个样子。重试的信息量是
 * "它在重试、试了几次"，不是"这里有三段几乎一样的话"。
 *
 * **只合并连着的**：中间隔了正文的两段属于两段对话，合起来会把时序抹平。
 * **留最后一条**：用户要知道它现在到哪一步了，不是它从哪一步开始的。
 */
function mergeNotices(
  rows: readonly (GuiRow | readonly GuiRow[])[],
): readonly (GuiRow | readonly GuiRow[])[] {
  const out: (GuiRow | readonly GuiRow[])[] = [];
  let run: GuiRow[] = [];
  const flush = (): void => {
    if (run.length === 0) {
      return;
    }
    const last = run[run.length - 1] as GuiRow;
    out.push(run.length === 1 ? last : { ...last, repeats: run.length });
    run = [];
  };
  for (const entry of rows) {
    const row = Array.isArray(entry) ? undefined : (entry as GuiRow);
    if (row?.kind === 'notice' && row.name !== undefined) {
      const head = run[0] as GuiRow | undefined;
      if (head !== undefined && !mergeable(head, row)) {
        flush();
      }
      run.push(row);
      continue;
    }
    flush();
    out.push(entry);
  }
  flush();
  return out;
}

/**
 * 挂得上工具行的那些请求。
 *
 * **只有审批挂得上**：协议里 `InputRequest` 根本没有 `callId`（`protocol/requests.ts`），
 * 一次 `ask_user` 的提问按设计就是转录里独立的一行。
 *
 * 还要求那一行**真的在屏幕上**——`tool.started` 之后尚无输出的工具行会被
 * `surfaceRows` 滤掉，往一个不存在的宿主上挂，请求就整个消失了。
 */
function nestedRequestIds(rows: readonly GuiRow[]): ReadonlySet<string> {
  const visibleCalls = new Set(
    rows
      .filter(
        (row): row is GuiRow & { callId: string } =>
          row.kind === 'tool' && row.callId !== undefined,
      )
      .map((row) => row.callId),
  );
  return new Set(
    rows
      .filter((row) => row.kind === 'request' && row.callId !== undefined)
      .filter((row) => visibleCalls.has(row.callId as string))
      .map((row) => row.id),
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
  pendingIds: readonly string[],
  outcomes: NonNullable<UiSession['requestOutcomes']>,
  onOpenLibrary?: (() => void) | undefined,
): readonly ReactNode[] {
  const ctx = { pendingIds, outcomes };
  const nested = nestedRequestIds(rows);
  const requests = rows.filter((row) => row.kind === 'request');
  const nodes: ReactNode[] = [];
  for (const entry of mergeNotices(groupTasks(rows.filter((row) => !nested.has(row.id))))) {
    if (Array.isArray(entry)) {
      nodes.push(<TaskListCard key={entry[0]?.id ?? 'tasks'} rows={entry} />);
      continue;
    }
    const row = entry as GuiRow;
    if (row.kind === 'request') {
      nodes.push(<RequestCard key={row.id} row={projectRequestRow(row, ctx)} />);
      continue;
    }
    const pinned = requests.filter(
      (request) => nested.has(request.id) && request.callId === row.callId,
    );
    nodes.push(
      <AssistantBodyRow key={row.id} row={row} onOpenLibrary={onOpenLibrary}>
        {pinned.map((request) => (
          <RequestCard key={request.id} row={projectRequestRow(request, ctx)} />
        ))}
      </AssistantBodyRow>,
    );
  }
  return nodes;
}

// `task` 不在里面：任务行走 `TaskListCard`，一份清单一张卡。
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
  if (props.row.kind === 'notice' || props.row.kind === 'unknown') {
    return <NoticeRow row={props.row} />;
  }
  return null;
}

/**
 * 一件产物。**它是转录里的一行**，位置就是它的归属：产出它的那一轮。
 *
 * 此前产物不进转录——从资料库按会话查一遍再整批挂到最后一个助手块上，于是上一轮的
 * 文件永远显示在最新一轮。协议里 `artifact.published` 一直都在（命令行早就消费了），
 * 只有这一端没接。
 */
function ArtifactRow(props: { row: GuiRow; onOpenLibrary?: (() => void) | undefined }) {
  const bytes = props.row.bytes;
  return (
    <Button
      type="text"
      className={styles.artifact ?? ''}
      data-artifact-card={props.row.id.replace(/^artifact-/, '')}
      data-row="artifact"
      onClick={props.onOpenLibrary}
    >
      <FileText size={16} />
      <span className={styles.artifactName}>{props.row.name}</span>
      {bytes === undefined ? null : (
        <span className={styles.artifactSize}>{formatBytes(bytes)}</span>
      )}
    </Button>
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
    return '出错';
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
