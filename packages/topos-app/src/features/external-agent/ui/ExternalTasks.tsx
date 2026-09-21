import { useState } from 'react';
import { Button } from 'antd';
import { ListChecks } from '@phosphor-icons/react';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { WorkspaceMonitor } from './WorkspaceMonitor.js';
import styles from './monitor.module.css';

export function ExternalTasks(props: {
  port: ExternalAgentPort;
  connected?: boolean;
  tasks: readonly ExternalTaskView[];
  sessionId: string;
  onOpen: (sessionId: string) => void;
  onConfigure?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  if (!props.tasks.length && !props.port.scopeId) {
    return null;
  }
  const active = props.tasks.filter((task) =>
    ['running', 'queued', 'awaiting-authorization'].includes(task.status),
  ).length;
  const count = active ? ` · ${active} 进行中` : ` · ${props.tasks.length}`;
  return (
    <section className={styles.runEntry} aria-label="外部任务">
      <Button
        type="text"
        size="small"
        icon={<ListChecks size={16} />}
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        Agent 运行{props.tasks.length ? count : ''}
      </Button>
      {(props.connected ?? props.port.connected?.()) === false ? (
        <span className={styles.muted}>连接已断开，保留最后状态</span>
      ) : null}
      {open ? (
        <WorkspaceMonitor
          port={props.port}
          tasks={props.tasks}
          sessionId={props.sessionId}
          onOpen={props.onOpen}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </section>
  );
}
