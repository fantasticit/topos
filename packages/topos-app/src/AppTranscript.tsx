import { Button } from 'antd';
import { Bot, Copy, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { Streamdown } from 'streamdown';
import 'streamdown/styles.css';

import type { UiSession } from './app-state.js';
import type { LibraryRow } from './live-state.js';
import { ProcessCard } from './ProcessCard.js';
import { RequestCard } from './RequestCard.js';
import { TaskListCard } from './TaskListCard.js';
import { UserMessage } from './UserMessage.js';
import {
  formatBytes,
  groupTurns,
  projectRequestRow,
  surfaceRows,
  visibleRows,
  type GuiRow,
  type TranscriptState,
} from './transcript-model.js';
import styles from './app-transcript.module.css';

export function TranscriptPane(props: {
  transcript: TranscriptState;
  session: UiSession | undefined;
  library?: readonly LibraryRow[];
  onOpenLibrary?: () => void;
}) {
  const rows = surfaceRows(visibleRows(props.transcript.rows, 0, 50));
  const blocks = groupTurns(rows);
  const artifacts = (props.library ?? []).filter(
    (item) => item.sessionId === props.session?.sessionId,
  );
  const pendingIds = props.session?.pendingRequests.map((item) => item.id) ?? [];
  const outcomes = props.session?.requestOutcomes ?? {};
  return (
    <section data-view="transcript" className={styles.list}>
      {blocks.map((block, index) => {
        if (block.kind === 'user') {
          return <UserTurn key={block.row.id} row={block.row} />;
        }
        const lastAssistant = !blocks.slice(index + 1).some((item) => item.kind === 'assistant');
        return (
          <AssistantTurn
            key={block.rows[0]?.id ?? 'assistant'}
            rows={block.rows}
            phase={props.session?.phase ?? 'idle'}
            artifacts={lastAssistant ? artifacts : []}
            pendingIds={pendingIds}
            outcomes={outcomes}
            onOpenLibrary={props.onOpenLibrary}
          />
        );
      })}
    </section>
  );
}

function UserTurn(props: { row: GuiRow }) {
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
        <UserMessage text={row.text ?? row.preview ?? ''} />
      </div>
    </article>
  );
}

function AssistantTurn(props: {
  rows: readonly GuiRow[];
  phase: UiSession['phase'];
  artifacts: readonly LibraryRow[];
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
              {assistantStatus(props.phase)}
            </span>
          </div>
        </div>
      </header>
      <div className={styles.body} data-assistant-body="true">
        {assistantSurface(props.rows, props.pendingIds, props.outcomes ?? {}, props.onOpenLibrary)}
        {props.artifacts.map((item) => (
          <Button
            key={item.id}
            type="text"
            className={styles.artifact ?? ''}
            data-artifact-card={item.id}
            onClick={props.onOpenLibrary}
          >
            <FileText size={16} />
            <span className={styles.artifactName}>{item.name}</span>
            <span className={styles.artifactSize}>{formatBytes(item.bytes)}</span>
          </Button>
        ))}
        {props.artifacts.length === 0 ? null : (
          <Button
            type="text"
            className={styles.artifactAll ?? ''}
            data-artifact-all="true"
            data-artifact-count={String(props.artifacts.length)}
            onClick={props.onOpenLibrary}
          >
            查看所有产物
          </Button>
        )}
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

function assistantSurface(
  rows: readonly GuiRow[],
  pendingIds: readonly string[],
  outcomes: NonNullable<UiSession['requestOutcomes']>,
  onOpenLibrary?: (() => void) | undefined,
): readonly ReactNode[] {
  const requests = rows.filter((row) => row.kind === 'request');
  const others = groupTasks(rows.filter((row) => row.kind !== 'request'));
  const placed = new Set<string>();
  const nodes: ReactNode[] = [];
  const ctx = { pendingIds, outcomes };
  for (const entry of others) {
    if (Array.isArray(entry)) {
      nodes.push(<TaskListCard key={entry[0]?.id ?? 'tasks'} rows={entry} />);
      continue;
    }
    const row = entry as GuiRow;
    const nested = requests.filter(
      (request) =>
        row.kind === 'tool' && request.callId !== undefined && request.callId === row.callId,
    );
    for (const request of nested) {
      placed.add(request.id);
    }
    nodes.push(
      <AssistantBodyRow key={row.id} row={row} onOpenLibrary={onOpenLibrary}>
        {nested.map((request) => (
          <RequestCard key={request.id} row={projectRequestRow(request, ctx)} />
        ))}
      </AssistantBodyRow>,
    );
  }
  for (const request of requests) {
    if (placed.has(request.id)) {
      continue;
    }
    nodes.push(<RequestCard key={request.id} row={projectRequestRow(request, ctx)} />);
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
  return null;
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
      <Streamdown
        mode={live ? 'streaming' : 'static'}
        isAnimating={live && Boolean(row.text)}
        parseIncompleteMarkdown={live}
        controls={false}
        lineNumbers={false}
      >
        {row.text ?? ''}
      </Streamdown>
    </div>
  );
}

function assistantStatus(phase: UiSession['phase']): string {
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
