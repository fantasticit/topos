import { useState } from 'react';
import { Button } from 'antd';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { ExternalTaskDetails } from './ExternalTaskDetails.js';
import styles from './external-agent.module.css';

export function ExternalTurnActions(props: {
  port: ExternalAgentPort;
  task: ExternalTaskView;
  sessionId: string;
  instructionId: string;
}) {
  const [open, setOpen] = useState(false);
  const turn = props.task.turns?.find((item) => item.id === props.instructionId);
  return (
    <span className={styles.turnActions}>
      <Button
        type="text"
        size="small"
        onClick={() => setOpen(true)}
        aria-label={`查看 ${props.task.profile.name} 本轮执行信息`}
      >
        执行信息
      </Button>
      <span className={styles.taskMeta}>
        {turn?.usage
          ? `输入 ${turn.usage.inputTokens.toLocaleString()} · 输出 ${turn.usage.outputTokens.toLocaleString()} token`
          : '用量尚未报告'}
      </span>
      {open ? <ExternalTaskDetails {...props} onClose={() => setOpen(false)} /> : null}
    </span>
  );
}
