import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { SurfaceSession } from '@topos/ui/surface.js';
import { Tooltip } from 'antd';

import {
  collaborationTaskCountOf,
  collaborationTasksOf,
  type CollaborationTaskFilter,
} from './collaboration-tasks.js';
import styles from './collaboration-pane.module.css';

const STATUS_LABELS: Readonly<Record<SurfaceSession['phase'], string>> = {
  idle: '已结束',
  running: '执行中',
  queued: '排队中',
  'needs-input': '待你确认',
  error: '执行失败',
};

function createdAtLabel(value: number | undefined): string {
  if (value === undefined) {
    return '';
  }
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(value);
}

function FilterButton(props: {
  readonly filter: CollaborationTaskFilter;
  readonly active: boolean;
  readonly count: number;
  readonly label: string;
  readonly onSelect: (filter: CollaborationTaskFilter) => void;
}) {
  return (
    <button
      type="button"
      aria-label={props.filter === 'active' ? '只看执行中的任务' : props.label}
      aria-pressed={props.active}
      data-active={String(props.active)}
      onClick={() => props.onSelect(props.filter)}
    >
      {props.label} <span>{props.count}</span>
    </button>
  );
}

export function TaskDirectory(props: {
  readonly sessions: readonly SurfaceSession[];
  readonly workspaceId: string;
  readonly teamId: string;
  readonly onOpenSession?: ((sessionId: string) => void) | undefined;
}) {
  const [filter, setFilter] = useState<CollaborationTaskFilter>('all');
  const [query, setQuery] = useState('');
  const tasks = useMemo(
    () =>
      collaborationTasksOf({
        sessions: props.sessions,
        workspaceId: props.workspaceId,
        teamId: props.teamId,
        filter,
        query,
      }),
    [filter, props.sessions, props.teamId, props.workspaceId, query],
  );
  const count = (target: CollaborationTaskFilter) =>
    collaborationTaskCountOf(props.sessions, props.workspaceId, props.teamId, target);

  return (
    <section className={styles.taskDirectory} aria-label="协作任务目录">
      <div className={styles.taskFilters}>
        <FilterButton
          filter="all"
          active={filter === 'all'}
          count={count('all')}
          label="全部"
          onSelect={setFilter}
        />
        <FilterButton
          filter="active"
          active={filter === 'active'}
          count={count('active')}
          label="进行中"
          onSelect={setFilter}
        />
        <FilterButton
          filter="needs-input"
          active={filter === 'needs-input'}
          count={count('needs-input')}
          label="待确认"
          onSelect={setFilter}
        />
      </div>
      <label className={styles.taskSearch}>
        <Search size={13} aria-hidden="true" />
        <input
          type="search"
          aria-label="搜索协作任务"
          placeholder="搜索任务或消息"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </label>
      <div className={styles.taskRows}>
        {tasks.map((task) => {
          const title = task.title ?? task.assistantName ?? '尚未命名的任务';
          return (
            <Tooltip title={title} placement="right" mouseEnterDelay={0.4} key={task.sessionId}>
              <button
                type="button"
                data-collaboration-task={task.sessionId}
                data-phase={task.phase}
                aria-label={title}
                onClick={() => props.onOpenSession?.(task.sessionId)}
              >
                <span className={styles.taskStatus} aria-hidden="true" />
                <strong>{title}</strong>
                <small>{STATUS_LABELS[task.phase]}</small>
                <time>{createdAtLabel(task.createdAt)}</time>
              </button>
            </Tooltip>
          );
        })}
        {tasks.length === 0 ? (
          <div
            className={styles.taskEmpty}
            data-collaboration-tasks-empty={query === '' ? 'team' : 'search'}
          >
            {query === ''
              ? '这支小队还没有任务，可从项目大厅发起。'
              : '没有匹配的任务，请清除或调整搜索条件。'}
          </div>
        ) : null}
      </div>
    </section>
  );
}
