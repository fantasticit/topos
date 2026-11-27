import { Button } from '@topos/ui/controls.js';
import {
  ChevronRight as CaretRight,
  CircleCheck as CheckCircle,
  Ban as Prohibit,
  CircleHelp as Question,
  TriangleAlert as Warning,
  CircleX as XCircle,
} from '@topos/ui/icons.js';
import { useId, useState } from 'react';

import type { SessionReplayRun } from '@topos/core/observability';
import type { RunStatus } from '@topos/core/protocol';

import {
  replayRunAdviceOf,
  replayTokenTotalOf,
} from '@/features/diagnostics/model/session-replay-view.js';
import styles from '@/shared/ui/session-replay.module.css';
import { durationTextOf } from '../../../shared/lib/moment-text.js';
import { RUN_INSPECT_ISSUE_LABELS, RUN_STATUS_LABELS } from '../model/run-inspect-labels.js';
import { AdviceBlock } from './AdviceBlock.js';
import { ReplayEntryRow } from './ReplayEntryRow.js';

/**
 * 一次运行在回放里的样子。
 *
 * **主分组是运行，不是轮次**：日常说的「一轮对话」对应的正是一次运行（用户发一句话
 * → agent 跑到底），而 `topos.turn.*` 编号的那个「轮次」是运行**内部**的循环步，
 * 只作为一个数字摆在小计里。
 *
 * ## 缺席的那一栏整个不在（design D8）
 *
 * `tokens` / `durationMs` / `steps` 缺席时**那一栏根本不渲染**，不是渲染成 0。
 * 一排 0 是在断言"什么都没烧、一瞬间就跑完了"，而事实是"当时没记下来，永远补不回来"
 * ——两者的下一步完全不同。
 *
 * ## 一个字的归因不新写
 *
 * 「为什么停」来自 `attributeRunFailure` + `failureRemedyOf`（`@topos/doctor`），
 * 渲染共用诊断页那份 `AdviceBlock`。各写一份的下场是同一台机器上两处给出不同结论，
 * 而那种分叉不会有人发现。
 */
export function ReplayRunCard(props: {
  run: SessionReplayRun;
  /** 这是第几次运行（从 0 数）。**日志顺序**，不是时间顺序。 */
  index: number;
  defaultOpen: boolean;
  /** 宿主按平台给的那段沙箱说明。空串即宿主没给——那时不在这里编一句。 */
  sandboxRemedy: string;
}) {
  const run = props.run;
  const [open, setOpen] = useState(props.defaultOpen);
  /*
   * **点开过一次就一直挂着。**
   *
   * 高度过渡要求条目在收合两个状态里都在场——收起那一帧内容若先消失，
   * `grid-template-rows` 就没有中间态可插值，收回去那一下会直接蹦掉。
   * 但也不能一进场就把每一次运行的条目全渲染出来：一条聊了两小时的会话有几十次
   * 运行，那是几千行 DOM，而用户九成九只点开一两次（这份文件开头那条裁决）。
   * 折中是**懒挂载、不卸载**：没点过的那几次一行都不渲染，点过的留着，
   * 于是第二次起的收合两个方向都走得完，第一次展开也照样过渡——容器本身一直在，
   * 变的只是它自己的 `grid-template-rows`。
   */
  const [mounted, setMounted] = useState(props.defaultOpen);
  const entriesId = useId();
  const tokens = replayTokenTotalOf(run);
  const advice = replayRunAdviceOf(run, props.sandboxRemedy);
  return (
    <div
      className={styles.run}
      data-replay-run=""
      data-run-index={String(props.index)}
      data-open={String(open)}
      data-status={run.status ?? ''}
      data-run-id={run.runId ?? ''}
      data-run-cause={advice?.cause ?? ''}
    >
      <div className={styles.runHead}>
        <Button
          type="text"
          size="small"
          className={styles.runToggle ?? ''}
          aria-expanded={open}
          aria-controls={entriesId}
          data-replay-run-toggle={String(props.index)}
          icon={<CaretRight className={styles.chevron} size={13} />}
          onClick={() => {
            setMounted(true);
            setOpen(!open);
          }}
        >
          第 {props.index + 1} 次运行
        </Button>
        {/*
         * 终态说中文，**同时换图标形状**——颜色不作唯一指示（色觉障碍的用户靠图形读）。
         * 码只留在 `data-status` 上给机器读。
         */}
        <span className={styles.runStatus}>
          {statusIconOf(run.status)}
          {run.status === undefined ? '未结束' : RUN_STATUS_LABELS[run.status]}
        </span>
      </div>
      <div className={styles.metrics}>
        <Metric name="turns" value={run.turns} suffix="轮" />
        {run.steps === undefined ? null : (
          <Metric name="steps" value={run.steps} suffix="次模型请求" />
        )}
        {/* **缺席就整个不摆**：0 是一个断言，而这里什么都不知道。 */}
        {tokens === undefined ? null : <Metric name="tokens" value={tokens} suffix="token" />}
        {run.durationMs === undefined ? null : (
          <span
            className={styles.metric}
            data-replay-metric="duration"
            data-value={String(run.durationMs)}
          >
            用时 {durationTextOf(run.durationMs)}
          </span>
        )}
        {run.model === undefined ? null : <span>使用模型 {run.model}</span>}
      </div>
      {tokens === undefined ? (
        <p className={styles.empty}>这次运行未留下用量记录：并非没有消耗，而是当时未记账。</p>
      ) : null}
      {advice === undefined ? null : <AdviceBlock advice={advice} />}
      {run.warnings.map((warning) => (
        <p
          key={`${warning.issue}-${warning.seq}`}
          className={styles.warning}
          data-run-warning={warning.issue}
        >
          {/* 说法取自 inspect 那张登记表，一个字都不新写；标识原样摆，它是跳回现场的线索。 */}
          <Warning size={12} aria-hidden="true" /> 日志第 {warning.seq} 条：
          {RUN_INSPECT_ISSUE_LABELS[warning.issue]}
          {warning.otherRunId === undefined ? '' : `（与之交叠的是 ${warning.otherRunId}）`}。
        </p>
      ))}
      {/*
       * **`inert` 而不是 `hidden`**：`hidden` 等价 `display: none`，高度一下归零，
       * 过渡当场作废；`inert` 只把这一段从读屏与 Tab 序列里摘掉，盒子还在。
       */}
      <div
        id={entriesId}
        className={styles.entriesBody}
        data-replay-entries=""
        {...(open ? {} : { inert: true })}
      >
        {mounted ? (
          <div className={styles.entries}>
            {run.entries.length === 0 ? (
              <p className={styles.empty}>该区间没有记录。</p>
            ) : (
              run.entries.map((entry) => (
                <ReplayEntryRow key={`${entry.kind}-${entry.seq}`} entry={entry} />
              ))
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Metric(props: { name: string; value: number; suffix: string }) {
  return (
    <span
      className={styles.metric}
      data-replay-metric={props.name}
      data-value={String(props.value)}
    >
      {props.value.toLocaleString('en-US')} {props.suffix}
    </span>
  );
}

/** 终态各一个形状。**「还没收场」是第三态**，与「收场了但失败了」不是一回事。 */
function statusIconOf(status: RunStatus | undefined) {
  if (status === undefined) {
    return <Question size={13} aria-hidden="true" />;
  }
  if (status === 'ok') {
    return <CheckCircle size={13} aria-hidden="true" />;
  }
  if (status === 'interrupted') {
    return <Prohibit size={13} aria-hidden="true" />;
  }
  return <XCircle size={13} aria-hidden="true" />;
}
