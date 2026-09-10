import { Fragment } from 'react';
import { Button } from 'antd';
import { AlertTriangle, ChevronRight, CircleDashed, Loader } from 'lucide-react';

import { cx } from '@/shared/lib/cx.js';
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
        <ChevronRight className={styles.chev} size={12} aria-hidden />
        <span className={styles.index}>{String(step.index).padStart(2, '0')}</span>
        <span className={styles.title}>{step.title}</span>
        {/*
         * **成功不摆标记。**缺省就是成了，而一屏十四枚同样的绿胶囊只会把真正该看的
         * 那一行压下去。偏离缺省的那几档才摆——且各带一枚图形，不只靠颜色。
         */}
        {step.notable && step.status !== '' ? (
          <span className={styles.pill} data-step-pill={step.outcome}>
            <StepMark outcome={step.outcome} />
            {step.status}
          </span>
        ) : null}
        <span className={styles.clock}>{props.clock}</span>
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
    return <AlertTriangle size={11} aria-hidden />;
  }
  if (props.outcome === 'running') {
    return <Loader size={11} aria-hidden />;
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
