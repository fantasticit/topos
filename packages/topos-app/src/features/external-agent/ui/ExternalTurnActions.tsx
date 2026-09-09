import { useState } from 'react';
import { Button, Tooltip } from 'antd';
import { ArrowDown, ArrowUp } from 'lucide-react';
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
  const [section, setSection] = useState<'input' | 'usage'>('input');
  const turn = props.task.turns?.find((item) => item.id === props.instructionId);
  return (
    <span className={styles.turnActions}>
      <Button
        type="text"
        size="small"
        onClick={() => {
          setSection('input');
          setOpen(true);
        }}
        aria-label={`查看 ${props.task.profile.name} 本轮执行信息`}
      >
        执行信息
      </Button>
      {turn?.usage ? (
        <Tooltip
          title={`输入 ${turn.usage.inputTokens.toLocaleString()} · 输出 ${turn.usage.outputTokens.toLocaleString()} · 缓存读取 ${turn.usage.cachedInputTokens.toLocaleString()} · 缓存写入 ${turn.usage.cacheWriteInputTokens.toLocaleString()}`}
        >
          <Button
            type="text"
            size="small"
            className={styles.usageButton ?? ''}
            aria-label="查看本轮 Token 用量"
            onClick={() => {
              setSection('usage');
              setOpen(true);
            }}
          >
            <span>
              <ArrowUp size={13} aria-hidden="true" />
              {compactTokens(turn.usage.inputTokens)}
            </span>
            <span>
              <ArrowDown size={13} aria-hidden="true" />
              {compactTokens(turn.usage.outputTokens)}
            </span>
            <span>token</span>
            {turn.usage.inputTokens > 0 ? (
              <span className={styles.cacheUsage}>
                <span className={styles.cacheTrack}>
                  <i style={{ width: `${cachePercent(turn.usage)}%` }} />
                </span>
                缓存 {cachePercent(turn.usage)}%
              </span>
            ) : null}
          </Button>
        </Tooltip>
      ) : (
        <span
          className={styles.usagePending}
          role="status"
          aria-label={isActiveTask(props.task) ? '用量统计中' : '本轮未报告用量'}
        >
          {isActiveTask(props.task) ? '统计中' : '—'}
        </span>
      )}
      {open ? (
        <ExternalTaskDetails {...props} initialTab={section} onClose={() => setOpen(false)} />
      ) : null}
    </span>
  );
}

function isActiveTask(task: ExternalTaskView): boolean {
  return ['awaiting-authorization', 'queued', 'running'].includes(task.status);
}

function compactTokens(value: number): string {
  if (value >= 1000000) {
    return `${(value / 1000000).toFixed(1)}M`;
  }
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
}
function cachePercent(usage: { inputTokens: number; cachedInputTokens: number }): number {
  return Math.min(100, Math.round((usage.cachedInputTokens / usage.inputTokens) * 100));
}
