import { Fragment } from 'react';
import { Button } from '@topos/ui/controls.js';
import { CaretRight, CircleDashed, CircleNotch, Warning } from '@phosphor-icons/react';

import { cx } from '@topos/ui/shared/lib/cx.js';
import type { ExecutionStep } from '../model/execution-log.js';
import styles from './execution-log.module.css';

/**
 * 时间线上的一步。
 *
 * **折叠态只答三件事**：第几步、做了什么、结果如何。展开才给细节，而机器对账用的
 * 那些字段（任务标识、授权指纹、宿主进程号、生命周期标识）**再往里一层**——它们没被
 * 删掉，是排障证据，但一个想知道"它做了什么"的人不该第一眼读到它们。
 *
 * 运动见 `execution-log.module.css`：正文从标题行下沿长出（0fr → 1fr，180 ms），
 * 标题行与左侧圆点不动，收起时视线回得去。
 */
export function ExecutionStepCard(props: {
  step: ExecutionStep;
  open: boolean;
  clock: string;
  onToggle: () => void;
}) {
  const { step, open } = props;
  return (
    <li
      className={styles.step}
      data-execution-step={step.index}
      data-step-kind={step.kind}
      data-step-outcome={step.outcome}
      data-step-notable={step.notable ? 'true' : 'false'}
      data-step-open={open ? 'true' : 'false'}
    >
      <Button
        type="text"
        className={cx(styles.head)}
        data-step-toggle={step.index}
        aria-expanded={open}
        onClick={props.onToggle}
      >
        {/*
         * **行内容包在自己这一层里。**
         *
         * 上一版把样式挂在 `.head > span` 上，也就是**猜 antd 会把 children 包进一层
         * `<span>`**——本仓这一版不包，于是那条规则命中了序号、标题、标记、时刻每一个，
         * 各自被强制 `width: 100%`：实测按钮 `scrollWidth` 1258 对 `clientWidth` 416，
         * 标题被压到 0 宽，整行只剩一个漂在溢出位的时刻。
         *
         * 现在这一层是自己的，样式不再依赖别人的内部 DOM。
         */}
        <span className={styles.row} data-step-row>
          <CaretRight className={styles.chev} size={12} aria-hidden />
          <span className={styles.index} data-step-index>
            {String(step.index).padStart(2, '0')}
          </span>
          {/*
           * **状态 · 内容摘要**：偏离缺省的那枚标记排在标题**前面**，让"是什么状态"
           * 先于"做了什么"进入视线。缺省态不摆标记——无标记不是无信息，是"正常"。
           */}
          {step.notable && step.status !== '' ? (
            <span className={styles.pill} data-step-pill={step.outcome}>
              <StepMark outcome={step.outcome} />
              {step.status}
            </span>
          ) : null}
          <span className={styles.title} data-step-title>
            {step.title}
          </span>
          <span className={styles.clock}>{props.clock}</span>
        </span>
      </Button>
      <div className={styles.body}>
        <div className={styles.bodyInner}>
          <div className={styles.content}>
            {step.details.length === 0 ? null : (
              <dl className={styles.detail}>
                {step.details.map((detail) => (
                  <Fragment key={detail.label}>
                    <dt>{detail.label}</dt>
                    <dd>{detail.value}</dd>
                  </Fragment>
                ))}
              </dl>
            )}
            {step.body === '' ? null : <pre className={styles.output}>{step.body}</pre>}
            <StepEvidence step={step} />
          </div>
        </div>
      </div>
    </li>
  );
}

/** 状态各带一枚图形：颜色不是唯一区分手段（`packages/topos-app/DESIGN.md`）。 */
function StepMark(props: { outcome: ExecutionStep['outcome'] }) {
  if (props.outcome === 'error') {
    return <Warning size={11} aria-hidden />;
  }
  if (props.outcome === 'running') {
    return <CircleNotch size={11} aria-hidden />;
  }
  return <CircleDashed size={11} aria-hidden />;
}

/**
 * **原始记录。**这里是那些 id / 指纹 / 进程号唯一该出现的地方。
 *
 * 一步只留前若干条原文，其余报数而不是静悄悄少掉——"另有 N 条"本身就是排障信息。
 */
function StepEvidence(props: { step: ExecutionStep }) {
  const { evidence, evidenceOmitted, index } = props.step;
  if (evidence.length === 0) {
    return null;
  }
  return (
    <details className={styles.raw} data-step-evidence={index}>
      <summary>
        原始记录（{evidence.length} 条
        {evidenceOmitted === 0 ? '' : `，另有 ${evidenceOmitted.toLocaleString()} 条未展开`}）
      </summary>
      {evidence.map((entry) => (
        <pre key={entry.seq} data-evidence-seq={entry.seq}>
          {`#${entry.seq} · ${entry.label}\n${entry.json}`}
        </pre>
      ))}
    </details>
  );
}
