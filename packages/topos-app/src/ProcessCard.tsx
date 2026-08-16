import type { ReactNode } from 'react';

import type { GuiRow } from './transcript-model.js';
import styles from './process-card.module.css';

export function ProcessCard(props: {
  row: GuiRow;
  children?: ReactNode;
  onOpenLibrary?: (() => void) | undefined;
}) {
  const row = props.row;
  const title = processTitle(row);
  return (
    <div
      className={styles.card}
      data-row={row.kind}
      data-call-id={row.callId}
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
      data-status={row.status}
      data-parent={row.parentId}
      data-locator={row.locator}
      data-work-focus={row.focused === true ? 'true' : undefined}
    >
      <div className={styles.head}>
        <span className={styles.dot} data-process-dot="" />
        <span className={styles.title} data-process-title={title}>
          {title}
        </span>
        {row.status === undefined ? null : (
          <span className={styles.state}>{processState(row.status)}</span>
        )}
      </div>
      {processDetail(row)}
      {row.locator === undefined ? null : (
        <button
          type="button"
          className={styles.open}
          data-open-library=""
          onClick={props.onOpenLibrary}
        >
          在资料库打开
        </button>
      )}
      {props.children}
    </div>
  );
}

function firstNonEmpty(...parts: Array<string | undefined>): string {
  for (const part of parts) {
    if (part !== undefined && part !== '') {
      return part;
    }
  }
  return '';
}

function processTitle(row: GuiRow): string {
  if (row.kind === 'subagent') {
    return firstNonEmpty(row.name, row.preview, row.id);
  }
  if (row.kind === 'tool') {
    return firstNonEmpty(row.name, row.preview);
  }
  if (row.kind === 'think') {
    return firstNonEmpty(row.text, row.preview);
  }
  return firstNonEmpty(row.preview, row.name);
}

function processDetail(row: GuiRow): ReactNode {
  const body = detailBody(row);
  if (body === '' || body === processTitle(row)) {
    return null;
  }
  return <div className={styles.detailBody}>{body}</div>;
}

function detailBody(row: GuiRow): string {
  if (row.kind === 'subagent' || row.kind === 'tool') {
    return row.preview ?? '';
  }
  if (row.kind === 'task') {
    return row.text ?? '';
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
  if (status === 'interrupted') {
    return '已中断';
  }
  return status;
}
