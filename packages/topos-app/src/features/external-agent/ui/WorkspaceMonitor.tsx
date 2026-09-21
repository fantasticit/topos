import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Select, Segmented } from 'antd';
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
            size="small"
            aria-label="运行范围"
            value={scope}
            onChange={(value) => setScope(String(value))}
            options={[
              { value: 'session', label: '当前任务', disabled: !props.sessionId },
              { value: 'workspace', label: '整个工作区' },
            ]}
          />
          <div className={styles.monitorTools} data-run-monitor-tools>
            <Select
              size="small"
              aria-label="筛选运行状态"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'running', label: '运行中' },
                { value: 'attention', label: '待处理' },
                { value: 'failed', label: '异常' },
                { value: 'completed', label: '已完成' },
              ]}
            />
            <Button
              size="small"
              className={styles.monitorRefresh ?? ''}
              aria-label="刷新"
              title="刷新运行状态"
              icon={<ArrowsClockwise size={14} />}
              loading={monitor.loading}
              disabled={!online}
              onClick={monitor.refresh}
            />
          </div>
          {!online ? <Alert type="warning" title="连接已断开，显示最后收到的状态。" /> : null}
          {monitor.error || error ? <Alert type="warning" title={error || monitor.error} /> : null}
          {monitor.loading && !items.length ? (
            <p className={styles.muted}>正在读取运行状态…</p>
          ) : null}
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
          {!rows.length && !monitor.loading ? (
            <p className={styles.muted}>当前范围没有匹配的运行。可在对话中选择 Agent 开始任务。</p>
          ) : null}
          {monitor.nextCursor ? (
            <Button loading={monitor.loading} onClick={monitor.loadMore}>
              加载更多实例
            </Button>
          ) : null}
          {monitor.updatedAt ? (
            <p className={styles.muted}>
              最近同步 {new Date(monitor.updatedAt).toLocaleTimeString()}
            </p>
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
    return ['running', 'queued', 'awaiting-authorization'].includes(row.status);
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
