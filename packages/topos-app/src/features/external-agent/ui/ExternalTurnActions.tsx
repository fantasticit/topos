import { useState } from 'react';
import { Button, Tooltip } from 'antd';
import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { ExternalTaskDetails } from './ExternalTaskDetails.js';
import styles from './external-agent.module.css';

/**
 * 本轮脚注那一行。**只摆用量读数。**
 *
 * 此前还并排着一个常驻的「执行信息」按钮，与旁边的复制图标黏成一个胶囊：
 * 用户每读一次用量，都得先把读数从两个动作里分辨出来。读数区不是操作区。
 *
 * 详情抽屉没有删，入口合并到用量读数本身（点它就是这一轮的用量页，其余分页在抽屉内切）。
 * **不再为它单独占一个按钮。**
 *
 * **有数与没数落在同一页。** 让目的地随"数字到没到"变化，等于让用户没法学会这个控件：
 * 同一个位置、同一次点击，今天进用量、明天进日志。这一格问的始终是"这一轮花了多少"，
 * 没数时那一页给的答案就是"还没报上来"——这也是个答案。
 */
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
      {turn?.usage ? (
        <Tooltip
          title={`输入 ${turn.usage.inputTokens.toLocaleString()} · 输出 ${turn.usage.outputTokens.toLocaleString()} · 缓存读取 ${turn.usage.cachedInputTokens.toLocaleString()} · 缓存写入 ${turn.usage.cacheWriteInputTokens.toLocaleString()}`}
        >
          <Button
            type="text"
            size="small"
            className={styles.usageButton ?? ''}
            aria-label="查看本轮 Token 用量"
            data-turn-usage={props.instructionId}
            onClick={() => setOpen(true)}
          >
            {/*
             * `data-usage` 标出这两格分别是输入还是输出。**不靠图标的 class 认**——
             * 那是图标库自己生成的，换一次库就全断（换 Phosphor 时正是这么断的），
             * 而"输入向上、输出向下"是这一行要守的语义，不该挂在表现层上。
             */}
            <span data-usage="input">
              <ArrowUp size={13} aria-hidden="true" />
              {compactTokens(turn.usage.inputTokens)}
            </span>
            <span data-usage="output">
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
        /*
         * **数字还没到，入口也得在。** 这一格此前是个不可点的 `span`——于是"还在跑、
         * 还没出数"这一档，本轮详情从转录里根本打不开，而那正是用户最想点进去的时候。
         * 入口在不在，不能取决于数字到没到。
         *
         * 用的是**与有数那一档同一个原生按钮**，不是挂了 `onClick` 的 `span`：光标、
         * 悬停态、焦点环、Tab 可达与回车/空格触发都由它自带，一样都不用重造。
         * `aria-live` 保住原先 `role="status"` 那份"数出来了会播报"的行为——按钮上不能
         * 再写 `role="status"`，那会把它自己的按钮语义盖掉。
         */
        <Button
          type="text"
          size="small"
          className={`${styles.usageButton ?? ''} ${styles.usagePending ?? ''}`}
          aria-live="polite"
          aria-label={`${isActiveTask(props.task) ? '用量统计中' : '本轮未报告用量'}，查看本轮用量详情`}
          data-turn-usage={props.instructionId}
          data-turn-usage-pending="true"
          onClick={() => setOpen(true)}
        >
          {isActiveTask(props.task) ? '统计中' : '—'}
        </Button>
      )}
      <ExternalTaskDetails
        {...props}
        open={open}
        initialTab="usage"
        onClose={() => setOpen(false)}
      />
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
