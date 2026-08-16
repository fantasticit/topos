import { Button } from 'antd';
import { Bot, Copy, FileText } from 'lucide-react';
import { Streamdown } from 'streamdown';
import 'streamdown/styles.css';

import type { UiSession } from './app-state.js';
import type { LibraryRow } from './live-state.js';
import { skillCapsuleOf } from './slash.js';
import {
  formatBytes,
  groupTurns,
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
  onAnswer: (approvalId: string, decision: 'allowed-once' | 'rejected') => void;
  onOpenLibrary?: () => void;
}) {
  const rows = surfaceRows(visibleRows(props.transcript.rows, 0, 50));
  const blocks = groupTurns(rows);
  const artifacts = (props.library ?? []).filter(
    (item) => item.sessionId === props.session?.sessionId,
  );
  const fromSession = props.session?.pendingRequests.map((item) => item.id) ?? [];
  const fromRows = rows.filter((row) => row.kind === 'approval').map((row) => row.id);
  const approvalIds = fromSession.length > 0 ? fromSession : fromRows;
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
            onOpenLibrary={props.onOpenLibrary}
          />
        );
      })}
      {approvalIds.map((id) => (
        <ApprovalCard
          key={id}
          approvalId={id}
          sessionId={props.session?.sessionId}
          onAnswer={props.onAnswer}
        />
      ))}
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
        {props.rows.map((row) => (
          <AssistantBodyRow key={row.id} row={row} />
        ))}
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

const PROCESS_KINDS = new Set(['think', 'tool', 'task', 'subagent', 'workflow']);

function AssistantBodyRow(props: { row: GuiRow }) {
  if (props.row.kind === 'text') {
    return <AssistantText row={props.row} />;
  }
  if (PROCESS_KINDS.has(props.row.kind)) {
    return <ProcessLine row={props.row} />;
  }
  return null;
}

function ProcessLine(props: { row: GuiRow }) {
  const row = props.row;
  const label = processLabel(row);
  const detail = row.preview ?? row.text ?? row.name ?? '';
  return (
    <div
      className={styles.process}
      data-row={row.kind}
      data-call-id={row.callId}
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
      data-status={row.status}
    >
      <span className={styles.processBody}>
        {label}
        {detail === '' ? null : <span>{detail}</span>}
      </span>
      {row.status === undefined ? null : (
        <span className={styles.processState}>{processState(row.status)}</span>
      )}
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

function ApprovalCard(props: {
  approvalId: string;
  sessionId: string | undefined;
  onAnswer: (approvalId: string, decision: 'allowed-once' | 'rejected') => void;
}) {
  return (
    <article
      className={styles.approval}
      data-approval-session={props.sessionId}
      data-dialog="false"
    >
      <button
        type="button"
        className={styles.approvalChoice}
        data-approval-card={props.approvalId}
        data-approval-allow={props.approvalId}
        data-approval-session={props.sessionId}
        onClick={() => {
          props.onAnswer(props.approvalId, 'allowed-once');
        }}
      >
        允许一次
      </button>
      <button
        type="button"
        className={styles.approvalChoice}
        data-approval-reject={props.approvalId}
        onClick={() => {
          props.onAnswer(props.approvalId, 'rejected');
        }}
      >
        拒绝
      </button>
    </article>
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
