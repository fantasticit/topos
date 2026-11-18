import { Button } from '@topos/ui/controls.js';

import type { ExecutionLogSummary, ExecutionStep } from '../model/execution-log.js';
import styles from './execution-log.module.css';

/**
 * **一句话答完"这次跑得怎么样"。**
 *
 * 这一条摆在时间线上方的理由，是十六行里十四行摆着同一枚绿胶囊时用户读到的东西：
 * 一屏视觉噪音，而"总共几步、砸了几步、跑了多久"一个都答不出来，得自己往下数。
 *
 * **砸了的那几步在这里直接点得到。**日志长到要截断时，跳转会先把全部步骤摊开——
 * 一个点了没反应的入口比不摆更糟。
 */
export function ExecutionLogHeadline(props: {
  summary: ExecutionLogSummary;
  onJump: (step: ExecutionStep) => void;
}) {
  const steps = props.summary.steps;
  const failed = steps.filter((step) => step.outcome === 'error');
  const running = steps.filter((step) => step.outcome === 'running');
  /** 被收走或被停止的那几步：既没砸也没跑完，摆成"全部完成"是在替用户下一个错结论。 */
  const unfinished = steps.filter((step) => step.notable && step.outcome === 'info');
  const duration = durationOf(props.summary);
  return (
    <div className={styles.summary} data-execution-log-summary={steps.length}>
      <div className={styles.summaryFacts}>
        <span className={styles.summaryTotal} data-summary-total={steps.length}>
          共 {steps.length} 步
        </span>
        {duration === '' ? null : <span data-summary-duration={duration}>用时 {duration}</span>}
        <span data-summary-failed={failed.length}>
          {failed.length === 0 ? '未出现失败' : `${failed.length} 步未通过`}
        </span>
        {running.length === 0 ? null : (
          <span data-summary-running={running.length}>{running.length} 步进行中</span>
        )}
        {unfinished.length === 0 ? null : (
          <span data-summary-unfinished={unfinished.length}>{unfinished.length} 步未完成</span>
        )}
      </div>
      {failed.length === 0 ? null : (
        <div className={styles.summaryJumps}>
          {failed.map((step) => (
            <Button
              key={step.id}
              size="small"
              data-summary-jump={step.index}
              onClick={() => props.onJump(step)}
            >
              查看第 {step.index} 步
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 首尾两条记录之间的跨度。缺时刻就不摆——编一个出来比空着更糟。 */
function durationOf(summary: ExecutionLogSummary): string {
  const { firstAt, lastAt } = summary;
  if (firstAt === undefined || lastAt === undefined || lastAt <= firstAt) {
    return '';
  }
  const seconds = Math.round((lastAt - firstAt) / 1000);
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} 分 ${seconds % 60} 秒`;
  }
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}
