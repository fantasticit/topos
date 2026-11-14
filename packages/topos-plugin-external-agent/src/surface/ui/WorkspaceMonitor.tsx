import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { useState } from 'react';
import { Select, Segmented } from 'antd';
import { MonitorFeedback } from './MonitorFeedback.js';
import { ArrowsClockwise } from '@phosphor-icons/react';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import type { MonitorItem } from '../model/monitor.js';
import { useMonitor } from '../application/use-monitor.js';
import { MonitorCard } from './MonitorCard.js';
import styles from './monitor.module.css';

/**
 * 「Agent 运行」那一份运行记录（会话检视的「任务监控」页签里的一个分区，design §23.15 S-APP-11b）。
 * 一条的详情经平台打开本插件自己的面板（`onInspect`），这里不再自带抽屉——它画在一块高度有限的
 * 隔离界面里，盖不住整个应用。
 */
export function WorkspaceMonitor(props: {
  port: ExternalAgentPort;
  sessionId?: string;
  tasks?: readonly ExternalTaskView[];
  onOpen: (id: string) => void;
  onInspect: (sessionId: string, taskId: string) => void;
}) {
  const monitor = useMonitor(props.port);
  const [scope, setScope] = useState(props.sessionId ? 'session' : 'workspace');
  const [filter, setFilter] = useState('all');
  const online = props.port.connected?.() !== false;
  const hasSnapshot = props.port.monitor && (online || monitor.items.length > 0);
  const items = hasSnapshot ? monitor.items : (props.tasks ?? []).map(monitorItemOf);
  const rows = items.filter(
    (row) =>
      matches(row, filter) && (scope === 'workspace' || row.ownerSessionId === props.sessionId),
  );
  return (
    <div
      className={`${styles.stack ?? ''} ${styles.embedded ?? ''}`}
      data-agent-activity-panel="true"
    >
      <Segmented
        block
        size="middle"
        aria-label="运行范围"
        value={scope}
        onChange={(value) => setScope(String(value))}
        options={[
          {
            value: 'session',
            label: <span className={styles.scopeLabel}>当前任务</span>,
            disabled: !props.sessionId,
          },
          { value: 'workspace', label: <span className={styles.scopeLabel}>整个工作区</span> },
        ]}
      />
      <div className={styles.monitorTools} data-run-monitor-tools>
        <Select
          style={{ width: '100%', height: 'var(--monitor-hit-size)' }}
          aria-label="筛选运行状态"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: '全部状态' },
            { value: 'running', label: '运行中' },
            { value: 'queued', label: '排队中' },
            { value: 'attention', label: '待处理' },
            { value: 'failed', label: '异常' },
            { value: 'completed', label: '已完成' },
          ]}
        />
        <WaitButton
          className={styles.monitorRefresh ?? ''}
          aria-label="刷新"
          title={
            monitor.updatedAt
              ? `刷新运行状态 · 上次读取成功 ${new Date(monitor.updatedAt).toLocaleTimeString()}`
              : '刷新运行状态'
          }
          icon={<ArrowsClockwise size={14} />}
          waiting={online && monitor.operation === 'refresh'}
          disabled={!online}
          onClick={monitor.refresh}
        />
      </div>
      <MonitorFeedback
        online={online}
        error={monitor.error}
        loading={monitor.operation === 'initial'}
        rows={rows.length}
        partial={Boolean(monitor.nextCursor)}
        filter={filter}
        onClear={() => setFilter('all')}
        onRetry={monitor.refresh}
        onLoadMore={monitor.loadMore}
        onReturn={() => undefined}
      />
      {rows.map((row) => (
        <MonitorCard
          key={row.id}
          row={row}
          online={online}
          onInspect={() => props.onInspect(row.ownerSessionId, row.id)}
          onOpen={() => props.onOpen(row.ownerSessionId)}
        />
      ))}
      {monitor.nextCursor && rows.length > 0 ? (
        <div className={styles.stack}>
          <span className={styles.muted}>当前显示已加载的运行记录。</span>
          <WaitButton
            disabled={!online}
            waiting={monitor.operation === 'more'}
            onClick={monitor.loadMore}
          >
            继续加载
          </WaitButton>
        </div>
      ) : null}
    </div>
  );
}

function matches(row: MonitorItem, filter: string) {
  if (filter === 'attention') {
    return row.needsAttention;
  }
  if (filter === 'running') {
    return row.status === 'running';
  }
  if (filter === 'failed') {
    return ['failed', 'interrupted'].includes(row.status);
  }
  return filter === 'all' || row.status === filter;
}
function monitorItemOf(task: ExternalTaskView): MonitorItem {
  return {
    id: task.id,
    workspaceId: '',
    ownerSessionId: task.ownerSessionId,
    title: task.lastInstruction?.text ?? task.task,
    ...(task.directory.isolated || task.directory.git ? { isolated: true } : {}),
    profile: task.profile,
    status: task.status,
    revision: task.revision,
    updatedAt: task.observation?.lastActivityAt ?? task.lastSubmittedAt ?? task.createdAt ?? 0,
    queued: task.queue.length,
    needsAttention: task.deliveryBlocked === true,
    ...(task.observation ? { observation: task.observation } : {}),
  };
}
