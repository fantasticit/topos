import { useState } from 'react';
import { Button } from 'antd';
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
}) {
  const [selected, setSelected] = useState<string>();
  const task = props.tasks.find((item) => item.id === selected);
  if (props.tasks.length === 0) {
    return null;
  }
  return (
    <section className={styles.tasks} aria-label="外部任务">
      {props.tasks.map((item) => (
        <details key={item.id} className={styles.details}>
          <summary>
            {item.profile.name} · {TASK_STATUS_LABELS[item.status] ?? item.status} ·{' '}
            {item.task.slice(0, 70)}
          </summary>
          <div className={styles.card}>
            <p>{item.directory.cwd}</p>
            <p>排队指令：{item.queue.length}</p>
            {item.error ? <p role="alert">{item.error}</p> : null}
            <div className={styles.actions}>
              <Button onClick={() => setSelected(item.id)}>执行详情与差异</Button>
              {item.sessionId !== props.sessionId ? (
                <Button onClick={() => props.onOpen(item.sessionId)}>打开外部会话</Button>
              ) : null}
            </div>
          </div>
        </details>
      ))}
      {task ? (
        <ExternalTaskDetails
          port={props.port}
          sessionId={props.sessionId}
          task={task}
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </section>
  );
}
