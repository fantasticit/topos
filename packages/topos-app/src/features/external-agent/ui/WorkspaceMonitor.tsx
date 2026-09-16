import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Select } from 'antd';
import { AppDrawer } from '@/shared/ui/AppOverlay.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { TASK_STATUS_LABELS } from '../model/types.js';
import {
  EXECUTION_PHASES,
  executionPhase,
  modelLabel,
  type MonitorItem,
} from '../model/monitor.js';
import { useMonitor } from '../application/use-monitor.js';
import { ContextReading } from './ContextReading.js';
import { ExternalTaskDetails } from './ExternalTaskDetails.js';
import styles from './monitor.module.css';

export function WorkspaceMonitor(props: {
  port: ExternalAgentPort;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const monitor = useMonitor(props.port);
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
      const task = await props.port.inspect?.(row.ownerSessionId, row.id);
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
  const rows = monitor.items.filter((row) => matches(row, filter));
  return (
    <AppDrawer
      open
      title="当前工作区 · 外部 Agent"
      size="large"
      onClose={props.onClose}
      styles={{ wrapper: { maxWidth: '100vw' } }}
    >
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <Select
            aria-label="筛选运行状态"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: '全部实例' },
              { value: 'running', label: '运行中' },
              { value: 'attention', label: '待处理' },
              { value: 'failed', label: '异常' },
              { value: 'completed', label: '已完成' },
            ]}
          />
          <Button loading={monitor.loading} disabled={!online} onClick={monitor.refresh}>
            刷新
          </Button>
        </div>
        {monitor.error || error ? <Alert type="warning" title={error || monitor.error} /> : null}
        <p className={styles.muted}>每一行对应一个对话中的独立实例。累计用量包含摘要操作。</p>
        {rows.map((row) => (
          <article className={styles.row} key={row.id}>
            <div className={styles.identity}>
              <strong>{row.profile.name}</strong>
              <span>{modelLabel(row.observation, row.profile.model)}</span>
            </div>
            <div className={styles.stack}>
              <span>
                {row.needsAttention ? '需要处理 · ' : ''}
                {EXECUTION_PHASES[executionPhase(row.status, row.observation, row.instructionId)] ??
                  TASK_STATUS_LABELS[row.status] ??
                  row.status}{' '}
                · 排队 {row.queued}
              </span>
              <ContextReading observation={row.observation} />
              <span className={styles.muted}>
                {row.usage
                  ? `累计 ↑ ${row.usage.inputTokens.toLocaleString()} · ↓ ${row.usage.outputTokens.toLocaleString()}${row.usage.complete ? '' : '（部分记录）'}`
                  : '累计用量未提供'}
              </span>
              <span className={styles.muted}>
                更新于 {new Date(row.updatedAt).toLocaleString()}
              </span>
            </div>
            <div className={styles.toolbar}>
              <Button
                type="link"
                onClick={() => {
                  props.onOpen(row.ownerSessionId);
                  props.onClose();
                }}
              >
                打开对话 {row.ownerTitle ?? row.ownerSessionId.slice(0, 8)}
              </Button>
              <Button disabled={!online} onClick={() => void inspect(row)}>
                查看详情
              </Button>
            </div>
          </article>
        ))}
        {rows.length === 0 && !monitor.loading ? <p>当前筛选下没有实例。</p> : null}
        {monitor.nextCursor ? (
          <Button loading={monitor.loading} onClick={monitor.loadMore}>
            加载更多实例
          </Button>
        ) : null}
        {monitor.updatedAt ? (
          <p className={styles.muted}>
            最近同步：{new Date(monitor.updatedAt).toLocaleTimeString()}
          </p>
        ) : null}
      </div>
      {selected ? (
        <ExternalTaskDetails
          port={props.port}
          task={selected}
          sessionId={selected.ownerSessionId}
          initialTab="context"
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </AppDrawer>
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
