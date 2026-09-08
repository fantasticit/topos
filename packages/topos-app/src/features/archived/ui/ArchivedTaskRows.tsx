import { Button } from 'antd';
import { Folder, RotateCcw, Trash2 } from 'lucide-react';

import {
  archivedTitleOf,
  groupArchivedByWorkspace,
  type ArchivedTaskRow,
} from '@/features/archived/model/index.js';
import styles from '@/features/archived/ui/archived-tasks.module.css';

/**
 * 归档时刻与创建时刻各写一句，**答不出就不写那一句**。
 *
 * 不拿 0 顶上：那会把一条答不出时刻的记录钉在 1970 年，而它多半只是一份旧标记
 * （标记从前不记时刻，见宿主 `archived-sessions.ts`）。
 */
function metaOf(row: ArchivedTaskRow): string {
  const parts: string[] = [];
  if (row.archivedAt !== undefined) {
    parts.push(`归档于 ${dateTimeOf(row.archivedAt)}`);
  } else {
    parts.push('归档时间未知');
  }
  if (row.createdAt !== undefined) {
    parts.push(`创建于 ${dateOf(row.createdAt)}`);
  }
  return parts.join(' · ');
}

function dateTimeOf(value: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function dateOf(value: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date(value));
}

function ArchivedRow(props: {
  readonly row: ArchivedTaskRow;
  readonly busy: boolean;
  readonly onRestore: (row: ArchivedTaskRow) => void;
  readonly onRemove: (row: ArchivedTaskRow) => void;
}) {
  const { row } = props;
  const shown = archivedTitleOf(row);
  return (
    <div className={styles.row} data-testid={`archived-row-${row.sessionId}`}>
      <span className={styles.who}>
        <span className={styles.name} data-untitled={String(shown.untitled)}>
          {shown.text}
        </span>
        <span className={styles.meta}>{metaOf(row)}</span>
      </span>
      <span className={styles.acts}>
        {/*
         * **删除是静默的图标钮，恢复才是有边框的那一枚。** 这一页上唯一拿走字节的动作
         * 不该长得比无损的那个更显眼；两枚的可读名字都带上任务标题，否则读屏软件听到的
         * 是一排一模一样的「永久删除」。
         */}
        <Button
          type="text"
          htmlType="button"
          className={styles.iconBtn ?? ''}
          aria-label={`永久删除任务：${shown.text}`}
          disabled={props.busy}
          icon={<Trash2 size={14} />}
          onClick={() => {
            props.onRemove(row);
          }}
        />
        <Button
          htmlType="button"
          aria-label={`恢复任务：${shown.text}`}
          disabled={props.busy}
          icon={<RotateCcw size={14} />}
          onClick={() => {
            props.onRestore(row);
          }}
        >
          恢复
        </Button>
      </span>
    </div>
  );
}

/**
 * 列表本体。**只有跨工作区那一档才分组**：在一个工作区里看自己的归档任务时，
 * 每条上面顶一个"topos"的组头是纯噪音。
 */
export function ArchivedTaskRows(props: {
  readonly rows: readonly ArchivedTaskRow[];
  readonly grouped: boolean;
  readonly busyId: string | null;
  readonly nameOf: (workspaceId: string) => string;
  readonly onRestore: (row: ArchivedTaskRow) => void;
  readonly onRemove: (row: ArchivedTaskRow) => void;
}) {
  const rowOf = (row: ArchivedTaskRow) => (
    <ArchivedRow
      key={row.sessionId}
      row={row}
      busy={props.busyId === row.sessionId}
      onRestore={props.onRestore}
      onRemove={props.onRemove}
    />
  );
  if (!props.grouped) {
    return <div className={styles.rows}>{props.rows.map(rowOf)}</div>;
  }
  return (
    <>
      {groupArchivedByWorkspace(props.rows).map((group) => (
        <section key={group.workspaceId} data-testid={`archived-group-${group.workspaceId}`}>
          <div className={styles.group}>
            <Folder size={14} aria-hidden />
            <b>{props.nameOf(group.workspaceId)}</b>
            <span className={styles.groupCount}>{group.rows.length} 个</span>
          </div>
          <div className={styles.rows}>{group.rows.map(rowOf)}</div>
        </section>
      ))}
    </>
  );
}
