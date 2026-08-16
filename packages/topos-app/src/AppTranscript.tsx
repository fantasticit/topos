import { Button } from 'antd';
import { Bot, Copy, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { Streamdown } from 'streamdown';
import 'streamdown/styles.css';

import type { UiSession } from './app-state.js';
import type { LibraryRow } from './live-state.js';
import { RequestCard } from './RequestCard.js';
import { skillCapsuleOf } from './slash.js';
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
  const capsule = skillCapsuleOf(row.text ?? row.preview ?? '');
  return (
    <article
      className={styles.userTurn}
      data-row={row.kind}
      data-role="user"
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
    >
      {capsule === undefined ? (
        <div className={styles.userBubble}>{row.text ?? row.preview}</div>
      ) : (
        <div className={styles.skillCapsule} data-skill-capsule={capsule.skillId}>
          <span data-skill-id={capsule.skillId}>{capsule.skillId}</span>
          {capsule.rest === '' ? null : <span>{capsule.rest}</span>}
        </div>
      )}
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
        {assistantSurface(props.rows, props.pendingIds, props.outcomes ?? {})}
        {props.artifacts.map((item) => (
          <button
            key={item.id}
            type="button"
            className={styles.artifact}
            data-artifact-card={item.id}
            onClick={props.onOpenLibrary}
          >
            <FileText size={16} />
            <span className={styles.artifactName}>{item.name}</span>
            <span className={styles.artifactSize}>{formatBytes(item.bytes)}</span>
          </button>
        ))}
        {props.artifacts.length === 0 ? null : (
          <button
            type="button"
            className={styles.artifactAll}
            data-artifact-all="true"
            data-artifact-count={String(props.artifacts.length)}
            onClick={props.onOpenLibrary}
          >
            查看所有产物
          </button>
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

function assistantSurface(
  rows: readonly GuiRow[],
  pendingIds: readonly string[],
  outcomes: NonNullable<UiSession['requestOutcomes']>,
): readonly ReactNode[] {
  const requests = rows.filter((row) => row.kind === 'request');
  const others = rows.filter((row) => row.kind !== 'request');
  const placed = new Set<string>();
  const nodes: ReactNode[] = [];
  const ctx = { pendingIds, outcomes };
  for (const row of others) {
    const nested = requests.filter(
      (request) =>
        row.kind === 'tool' && request.callId !== undefined && request.callId === row.callId,
    );
    for (const request of nested) {
      placed.add(request.id);
    }
    nodes.push(
      <AssistantBodyRow key={row.id} row={row}>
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

const PROCESS_KINDS = new Set(['think', 'tool', 'task', 'subagent', 'workflow']);

function AssistantBodyRow(props: { row: GuiRow; children?: ReactNode }) {
  if (props.row.kind === 'text') {
    return <AssistantText row={props.row} />;
  }
  if (PROCESS_KINDS.has(props.row.kind)) {
    return <ProcessLine row={props.row}>{props.children}</ProcessLine>;
  }
  return null;
}

function ProcessLine(props: { row: GuiRow; children?: ReactNode }) {
  const row = props.row;
  const label = processLabel(row);
  const detail = row.preview ?? row.text ?? row.name ?? '';
  return (
    <div
      data-row={row.kind}
      data-call-id={row.callId}
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
      data-status={row.status}
      data-work-focus={row.focused === true ? 'true' : undefined}
    >
      <div className={styles.process}>
        <span className={styles.processBody}>
          {label}
          {detail === '' ? null : <span>{detail}</span>}
        </span>
        {row.status === undefined ? null : (
          <span className={styles.processState}>{processState(row.status)}</span>
        )}
      </div>
      {props.children}
    </div>
  );
}

function processLabel(row: GuiRow): string {
  if (row.kind === 'think') {
    return 'Think · ';
  }
  if (row.kind === 'tool') {
    return 'Tool call · ';
  }
  if (row.kind === 'task' || row.kind === 'workflow') {
    return '# ';
  }
  return '';
}

function processState(status: string): string {
  if (status === 'in_progress' || status === 'running') {
    return '运行中';
  }
  if (status === 'done' || status === 'completed') {
    return '已完成';
  }
  if (status === 'blocked') {
    return '受阻';
  }
  if (status === 'failed') {
    return '失败';
  }
  return status;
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
