import { useState } from 'react';
import { Badge, Button } from 'antd';
import { Terminal } from '@phosphor-icons/react';
import {
  TASK_STATUS_LABELS,
  type ExternalAgentPort,
  type ExternalTaskView,
} from '../model/types.js';
import { ExternalTaskDetails } from './ExternalTaskDetails.js';
import styles from './external-agent.module.css';

export function ExternalTasks(props: {
  port: ExternalAgentPort;
  tasks: readonly ExternalTaskView[];
  sessionId: string;
  onOpen: (sessionId: string) => void;
  onConfigure?: (() => void) | undefined;
}) {
  const [selected, setSelected] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const task = props.tasks.find((item) => item.id === selected);
  if (props.tasks.length === 0) {
    return null;
  }
  return (
    <section className={styles.tasks} aria-label="外部任务">
      {props.tasks.map((item) =>
        item.delivery === 'conversation' ? (
          <div key={item.id} className={styles.inlineTask} data-external-task={item.id}>
            <Button
              type="text"
              size="small"
              onClick={() => {
                setSelected(item.id);
                setDetailsOpen(true);
              }}
              aria-label={`查看 ${item.profile.name} 执行详情`}
            >
              {item.profile.name} · 执行记录与差异
            </Button>
            {item.queue.length > 0 ? (
              <span className={styles.taskMeta}>排队 {item.queue.length}</span>
            ) : null}
            {item.status === 'failed' && props.onConfigure ? (
              <Button
                type="text"
                size="small"
                aria-label={`配置 ${item.profile.name}`}
                onClick={props.onConfigure}
              >
                配置 Agent
              </Button>
            ) : null}
          </div>
        ) : (
          <div key={item.id} className={styles.taskRow} data-external-task={item.id}>
            <Terminal size={16} aria-hidden="true" />
            <strong>{item.profile.name}</strong>
            <Badge
              status={taskBadge(item.status)}
              text={TASK_STATUS_LABELS[item.status] ?? item.status}
            />
            <span className={styles.taskTitle} title={item.task}>
              {item.task}
            </span>
            {item.queue.length > 0 ? (
              <span className={styles.taskMeta}>排队 {item.queue.length}</span>
            ) : null}
            <div className={styles.taskActions}>
              {props.onConfigure ? (
                <Button
                  size="small"
                  type="text"
                  aria-label={`配置 ${item.profile.name}`}
                  onClick={props.onConfigure}
                >
                  配置
                </Button>
              ) : null}
              <Button
                size="small"
                type="text"
                aria-label={`查看 ${item.profile.name} 执行详情`}
                onClick={() => {
                  setSelected(item.id);
                  setDetailsOpen(true);
                }}
              >
                执行详情
              </Button>
              {item.delivery !== 'conversation' && item.sessionId !== props.sessionId ? (
                <Button size="small" type="text" onClick={() => props.onOpen(item.sessionId)}>
                  打开会话
                </Button>
              ) : null}
            </div>
          </div>
        ),
      )}
      {task ? (
        <ExternalTaskDetails
          key={task.id}
          open={detailsOpen}
          port={props.port}
          sessionId={props.sessionId}
          task={task}
          onClose={() => setDetailsOpen(false)}
        />
      ) : null}
    </section>
  );
}

function taskBadge(status: string): 'error' | 'success' | 'processing' | 'default' {
  if (status === 'failed') {
    return 'error';
  }
  if (status === 'completed') {
    return 'success';
  }
  return ['running', 'queued', 'awaiting-authorization'].includes(status)
    ? 'processing'
    : 'default';
}
