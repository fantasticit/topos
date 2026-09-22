import { useEffect, useRef, useState } from 'react';
import { Button, Select, Segmented } from 'antd';
import { MonitorFeedback } from './MonitorFeedback.js';
import { OperationError } from './OperationError.js';
import { ArrowsClockwise } from '@phosphor-icons/react';
import { AppDrawer } from '@/shared/ui/AppOverlay.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import type { MonitorItem } from '../model/monitor.js';
import { useMonitor } from '../application/use-monitor.js';
import { ExternalTaskDetails } from './ExternalTaskDetails.js';
import { MonitorCard } from './MonitorCard.js';
import styles from './monitor.module.css';

export function WorkspaceMonitor(props: {
  port: ExternalAgentPort;
  sessionId?: string;
  tasks?: readonly ExternalTaskView[];
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const monitor = useMonitor(props.port);
  const [scope, setScope] = useState(props.sessionId ? 'session' : 'workspace');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState<ExternalTaskView>();
  const [error, setError] = useState('');
  const request = useRef({ version: 0 });
  useEffect(() => {
    const guard = request.current;
    guard.version++;
    setSelected(undefined);
    setError('');
    return () => {
      guard.version++;
    };
  }, [props.port]);
  const online = props.port.connected?.() !== false;
  const inspect = async (row: MonitorItem) => {
    const sequence = ++request.current.version;
    try {
      const task = props.port.inspect
        ? await props.port.inspect(row.ownerSessionId, row.id)
        : props.tasks?.find((one) => one.id === row.id);
      if (sequence === request.current.version) {
        setSelected(task);
        setError('');
      }
    } catch (failure) {
      if (sequence === request.current.version) {
        setError(String(failure));
      }
    }
  };
  const hasSnapshot = props.port.monitor && (online || monitor.items.length > 0);
  const items = hasSnapshot ? monitor.items : (props.tasks ?? []).map(monitorItemOf);
  const rows = items.filter(
    (row) =>
      matches(row, filter) && (scope === 'workspace' || row.ownerSessionId === props.sessionId),
  );
  return (
    <>
      <AppDrawer
        open={!selected}
        title="Agent 运行"
        mask={false}
        size={360}
        onClose={props.onClose}
        styles={{ wrapper: { maxWidth: '100vw' }, body: { padding: 16 } }}
      >
        <div className={styles.stack}>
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
            <Button
              className={styles.monitorRefresh ?? ''}
              aria-label="刷新"
              title={
                monitor.updatedAt
                  ? `刷新运行状态 · 上次读取成功 ${new Date(monitor.updatedAt).toLocaleTimeString()}`
                  : '刷新运行状态'
              }
              icon={<ArrowsClockwise size={14} />}
              loading={online && monitor.loading}
              disabled={!online}
              onClick={monitor.refresh}
            />
          </div>
          {error ? (
            <OperationError
              title="无法读取运行详情"
              error={error}
              guidance="详情未能加载，请稍后重新打开该任务的详情。"
            />
          ) : null}
          <MonitorFeedback
            online={online}
            error={monitor.error}
            loading={monitor.loading}
            rows={rows.length}
            partial={Boolean(monitor.nextCursor)}
            filter={filter}
            onClear={() => setFilter('all')}
            onRetry={() => {
              setError('');
              monitor.refresh();
            }}
            onLoadMore={monitor.loadMore}
            onReturn={props.onClose}
          />
          {rows.map((row) => (
            <MonitorCard
              key={row.id}
              row={row}
              online={online}
              onInspect={
                props.port.inspect || props.tasks?.some((one) => one.id === row.id)
                  ? () => void inspect(row)
                  : undefined
              }
              onOpen={() => {
                props.onOpen(row.ownerSessionId);
                props.onClose();
              }}
            />
          ))}
          {monitor.nextCursor && rows.length > 0 ? (
            <div className={styles.stack}>
              <span className={styles.muted}>当前显示已加载的运行记录。</span>
              <Button disabled={!online} loading={monitor.loading} onClick={monitor.loadMore}>
                继续加载
              </Button>
            </div>
          ) : null}
        </div>
      </AppDrawer>
      {selected ? (
        <ExternalTaskDetails
          port={props.port}
          task={selected}
          sessionId={selected.ownerSessionId}
          initialTab="context"
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </>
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
