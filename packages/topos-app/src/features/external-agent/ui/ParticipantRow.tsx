import { useState } from 'react';
import { Alert, Button } from 'antd';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { TASK_STATUS_LABELS } from '../model/types.js';
import { EXECUTION_PHASES, executionPhase, modelLabel } from '../model/monitor.js';
import { ContextReading } from './ContextReading.js';
import styles from './monitor.module.css';

export function ParticipantRow(props: {
  task: ExternalTaskView;
  port: ExternalAgentPort;
  sessionId: string;
  onDetails: () => void;
}) {
  const { task, port, sessionId } = props;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = ['running', 'queued', 'awaiting-authorization'].includes(task.status);
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      setError('');
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className={styles.participant} data-external-task={task.id}>
      <div className={styles.participantIdentity}>
        <strong>{task.profile.name}</strong>
        <span className={styles.muted}>{modelLabel(task.observation, task.profile.model)}</span>
      </div>
      <div className={styles.participantFacts}>
        <span>
          {EXECUTION_PHASES[
            executionPhase(task.status, task.observation, task.lastInstruction?.id)
          ] ?? TASK_STATUS_LABELS[task.status]}{' '}
          · 排队 {task.queue.length}
          {task.deliveryBlocked ? ' · 需要核对结果' : ''}
        </span>
        <ContextReading observation={task.observation} />
        {task.observation ? (
          <span
            className={styles.muted}
            title={new Date(task.observation.lastActivityAt).toLocaleString()}
          >
            最后活动 {new Date(task.observation.lastActivityAt).toLocaleTimeString()}
          </span>
        ) : null}
      </div>
      <div className={styles.toolbar}>
        <Button
          size="small"
          aria-label={`查看 ${task.profile.name} 执行详情`}
          onClick={props.onDetails}
        >
          详情
        </Button>
        {port.pauseHandoffs ? (
          <Button
            size="small"
            disabled={busy || port.connected?.() === false}
            onClick={() =>
              void perform(() => port.pauseHandoffs!(sessionId, task.id, !task.handoffsPaused))
            }
          >
            {task.handoffsPaused ? '恢复交接' : '暂停交接'}
          </Button>
        ) : null}
        {active ? (
          <Button
            size="small"
            danger
            disabled={busy || port.connected?.() === false}
            title="停止执行并取消排队指令"
            onClick={() => void perform(() => port.cancel(sessionId, task.id))}
          >
            停止
          </Button>
        ) : null}
      </div>
      {error ? <Alert type="error" title={error} /> : null}
    </article>
  );
}
