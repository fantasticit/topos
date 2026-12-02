import { useCallback, useMemo, useRef, useState } from 'react';
import { Button } from '@topos/ui/controls.js';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';

import { summarizeExecutionLog, type ExecutionStep } from '../model/execution-log.js';
import type { ExternalLog, ExternalProfile } from '../model/types.js';
import { ExecutionLogHeadline } from './ExecutionLogSummary.js';
import { ExecutionStepCard } from './ExecutionStepCard.js';
import styles from './execution-log.module.css';

/** 一屏最多摆这么多步；更早的收在「查看全部」后面。 */
const VISIBLE_STEPS = 30;

/**
 * **执行日志：一条时间线，一步一张可折叠的卡。**
 *
 * 这里替掉的是把整条任务的内部记录原样倒进 `<pre>` 的那一段。折叠规则与取舍写在
 * `model/execution-log.ts` 的文件头上；初稿见
 * `openspec/changes/topos-external-agent/assets/ux-execution-log-v1.png`（S20 · v1）。
 */
export function ExecutionLogTimeline(props: {
  logs: readonly ExternalLog[];
  provider: ExternalProfile['provider'];
  taskStatus: string;
  busy?: boolean;
  disabled?: boolean;
  onLoadMore?: () => void;
}) {
  const { logs, provider, taskStatus } = props;
  const summary = useMemo(
    () => summarizeExecutionLog(logs, provider, taskStatus),
    [logs, provider, taskStatus],
  );
  /** 只记**用户改过**的那几步；没改过的一律听默认规则，新步骤进来时不会被旧快照按住。 */
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
  const [all, setAll] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const steps = summary.steps;
  /**
   * **跳到砸了的那一步。**先摊开被截断的部分，否则点了会落在一个还没渲染的节点上。
   * 滚动是可选的：无排版环境（单测）里没有 `scrollIntoView`，缺它不该让展开也一起失效。
   */
  const jump = useCallback((step: ExecutionStep) => {
    setAll(true);
    setToggled((current) => ({ ...current, [step.id]: true }));
    const node = board.current?.querySelector(`[data-execution-step="${step.index}"]`);
    if (node instanceof HTMLElement && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, []);
  const overflow = !all && steps.length > VISIBLE_STEPS;
  const shown = overflow ? steps.slice(steps.length - VISIBLE_STEPS) : steps;

  if (steps.length === 0) {
    return (
      <div className={styles.empty} data-execution-log-empty>
        <span>这一轮还没有产生执行记录。</span>
        <span>指令提交后，提交、授权与工具调用会按顺序出现在这里。</span>
      </div>
    );
  }
  return (
    <div data-execution-log={steps.length} ref={board}>
      <ExecutionLogHeadline summary={summary} onJump={jump} />
      <ol className={styles.timeline}>
        {shown.map((step) => (
          <ExecutionStepCard
            key={step.id}
            step={step}
            open={toggled[step.id] ?? defaultOpen(step)}
            clock={clockOf(step.at, summary.firstAt)}
            onToggle={() =>
              setToggled((current) => ({
                ...current,
                [step.id]: !(current[step.id] ?? defaultOpen(step)),
              }))
            }
          />
        ))}
      </ol>
      {overflow ? (
        <div className={styles.footer}>
          <span>
            仅显示最近 {VISIBLE_STEPS} 步，另有 {steps.length - VISIBLE_STEPS} 步
          </span>
          <Button size="small" data-execution-log-more onClick={() => setAll(true)}>
            查看全部
          </Button>
        </div>
      ) : null}
      <div className={styles.footer}>
        <span data-execution-log-merged={summary.merged}>
          已合并 {summary.merged.toLocaleString()} 条流式分片，原文保留在各步的原始记录中
        </span>
        {props.onLoadMore === undefined ? null : (
          <WaitButton
            size="small"
            waiting={props.busy === true}
            disabled={props.disabled === true}
            data-execution-log-next
            onClick={props.onLoadMore}
          >
            加载后续日志
          </WaitButton>
        )}
      </div>
    </div>
  );
}

/**
 * **砸了的那一步默认展开。**
 *
 * 打开这扇窗就是为了看它；让用户再点一次才看得到，等于没做。其余一律折叠——
 * 一屏几十步，全展开与原来那段 `<pre>` 没有区别。
 */
function defaultOpen(step: ExecutionStep): boolean {
  return step.outcome === 'error';
}

/** 相对这一轮第一条记录的偏移；绝对时间戳是给机器对账的，不摆在折叠态。 */
function clockOf(at: number | undefined, firstAt: number | undefined): string {
  if (at === undefined || firstAt === undefined) {
    return '';
  }
  const seconds = Math.max(0, Math.round((at - firstAt) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
