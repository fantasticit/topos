import { useRef, useState } from 'react';
import { Button } from 'antd';
import { ListChecks } from '@phosphor-icons/react';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { WorkspaceMonitor } from './WorkspaceMonitor.js';
import styles from './monitor.module.css';

export function ExternalTasks(props: {
  port: ExternalAgentPort;
  connected?: boolean;
  embedded?: boolean;
  tasks: readonly ExternalTaskView[];
  sessionId: string;
  onOpen: (sessionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const currentTasks = props.tasks.filter((task) => task.ownerSessionId === props.sessionId);
  if (!currentTasks.length) {
    return null;
  }
  const active = currentTasks.filter((task) =>
    ['running', 'queued', 'awaiting-authorization'].includes(task.status),
  ).length;
  const online = (props.connected ?? props.port.connected?.()) !== false;
  if (props.embedded) {
    return (
      <WorkspaceMonitor
        embedded
        port={props.port}
        tasks={currentTasks}
        sessionId={props.sessionId}
        onOpen={props.onOpen}
      />
    );
  }
  const label = `展开 Agent 运行${active ? `：${active} 项未完成` : ''}${online ? '' : '，连接已断开'}`;
  return (
    <section className={styles.runEntry} aria-label="外部任务" data-external-dock>
      <Button
        ref={trigger}
        className={styles.runTrigger ?? ''}
        icon={<ListChecks size={16} />}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className={styles.runTriggerLabel}>Agent 运行</span>
        {active > 0 ? <span className={styles.runTriggerCount}>{active}</span> : null}
      </Button>
      {open ? (
        <WorkspaceMonitor
          port={props.port}
          tasks={props.tasks}
          sessionId={props.sessionId}
          onOpen={props.onOpen}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        />
      ) : null}
    </section>
  );
}
