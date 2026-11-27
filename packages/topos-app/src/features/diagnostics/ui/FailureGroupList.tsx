import { Button } from '@topos/ui/controls.js';
import {
  ChevronRight as CaretRight,
  Ban as Prohibit,
  CircleX as XCircle,
} from '@topos/ui/icons.js';
import { useId, useState } from 'react';

import type { FailureGroup } from '../model/failure-groups.js';
import { AdviceBlock } from './AdviceBlock.js';
// 时刻的写法**只有一份**，与转录里用的是同一个函数——理由见 `moment-text.ts`。
import type { RunRecord } from '@/features/diagnostics/model/run-ledger.js';
import { timeTextOf } from '../../../shared/lib/moment-text.js';
import { RUN_STATUS_LABELS } from '../model/run-inspect-labels.js';
import { RunIdChip } from './RunIdChip.js';
import styles from './diagnostics-center.module.css';

/**
 * 没能好好收场的运行，**按「同一件事」并成组**摆出来。
 *
 * ## 改的是什么
 *
 * 此前一次失败一张卡片，于是同一个 `ECONNRESET` 连炸三次就有三张一字不差的卡片，
 * 每张把整段归因与整串下一步抄一遍，三条占满整屏。它同时犯了两个错：淹没了别的
 * 失败类型，又让人以为出了三种不同的问题。
 *
 * 现在一组一张卡：**失败类型是主语**（摆最重），**次数**跟在它后面，**措辞只出一份**，
 * 各次的标识与时刻收进一个展开区——用户只有在真要去查某一次时才需要它们。
 *
 * ## 时刻摆的是绝对时间，不是「几分钟前」
 *
 * 这一页要回答的是「是不是同一分钟里连着炸的」，而那正好是相对时间答不出的问题；
 * 相对时间还得靠一个不停走的 `now` 才不会说谎。**跨度**（`spanMs`）由聚合那一层
 * 算好，这里只负责说人话。
 *
 * ## 分组不在这里算
 *
 * `failureGroupsOf` 是纯函数，单独有用例与变异检验。逻辑长在组件里的话，就只能靠
 * 渲染整棵树来测，而那种用例答得出的只有"屏幕上有几张卡片"。
 */
export function FailureGroupList(props: {
  groups: readonly FailureGroup[];
  /** 「今天」是哪一天，用来决定时刻要不要带上日期。读一次钉住，别每次重渲都读。 */
  today: number;
  onInspect: (run: RunRecord) => void;
}) {
  return (
    <div className={styles.groups} data-failure-groups="">
      {props.groups.map((group) => (
        <FailureGroupCard
          key={group.key}
          group={group}
          today={props.today}
          onInspect={props.onInspect}
        />
      ))}
    </div>
  );
}

/**
 * 一组失败。
 *
 * **中止单独用琥珀色**：它照样是"整轮停了"，但不是失败（`attribution.ts` 的原话），
 * 一屏红卡里混着一条被用户自己掐掉的运行，读到的是一个假的故障。
 */
function FailureGroupCard(props: {
  group: FailureGroup;
  today: number;
  onInspect: (run: RunRecord) => void;
}) {
  const group = props.group;
  const count = group.runs.length;
  /* 只有一次时直接摊开：为看一条记录而多点一下，那个折叠就只剩碍事。 */
  const [open, setOpen] = useState(count === 1);
  const listId = useId();
  const interrupted = group.advice?.cause === 'interrupted';
  /*
   * **这一批卡是等后台答完才出现的**：台账里的一条记录要等 `run.finished` 那一帧到了
   * 才够得上"失败"（`run-ledger.ts`：没收场的一律不算），所以一张卡上屏的时刻就是
   * 宿主把那次运行的终态送到的时刻。样式与 `:nth-child` 错峰在 `ui-material.css`。
   *
   * **重新检测不会重放**：那颗钮只重跑环境自检，动不了这一列；分组本身按 `group.key`
   * 复用节点，同一个错误码再炸一次只是把「N 次」加一，卡片不重挂。
   */
  return (
    <div
      className={styles.group}
      data-enter="true"
      data-failure-group=""
      data-cause={group.advice?.cause ?? ''}
      data-error-code={group.errorCode ?? ''}
      data-count={String(count)}
      data-occurrences-open={String(open)}
    >
      <div className={styles.groupHead}>
        <span className={styles.groupIcon} aria-hidden="true">
          {interrupted ? <Prohibit size={15} /> : <XCircle size={15} />}
        </span>
        <div className={styles.groupTitleBox}>
          <div className={styles.groupTitleRow}>
            {/*
             * **失败类型是这张卡的主语。** 此前它与运行标识、终态挤成一排同样大小的
             * 灰芯片，而旁边那个次要动作的按钮反倒比它显眼。
             */}
            {/* 这张卡的主语（上面那句注释已经说过）：用户第一件事就是拿它去搜。 */}
            <span className={styles.groupTitle} data-selectable>
              {group.errorCode ?? RUN_STATUS_LABELS[group.status]}
            </span>
            {/*
             * 终态那句中文**只在标题被错误码占着时才补**：没有错误码时标题本来就是
             * 它，再摆一遍就成了「被掐掉了 被掐掉了」。
             */}
            {group.errorCode === undefined ? null : (
              <span className={styles.groupStatus}>{RUN_STATUS_LABELS[group.status]}</span>
            )}
            {count === 1 ? null : (
              <span className={styles.tally} data-failure-count={String(count)}>
                {count} 次
              </span>
            )}
          </div>
          <p className={styles.groupMeta}>{metaTextOf(group, props.today)}</p>
        </div>
      </div>
      {/* 措辞**整组一份**，这正是这次改版要治的那件事。 */}
      {group.advice === undefined ? null : <AdviceBlock advice={group.advice} />}
      {/*
       * 展开各次记录。**全卡最轻的一个控件**：多数时候用户只需要读上面那段话。
       * 用 antd `Button` 而不是手写原生按钮——理由见 `chrome-button` 用例。
       */}
      <Button
        type="text"
        size="small"
        className={styles.disclosure ?? ''}
        aria-expanded={open}
        /*
         * `aria-controls` 现在**一直给**：那一段不再是条件渲染的（高度过渡要它在场，
         * 见下面那条注释），因此指向的 id 任何时候都存在，不会留下悬空引用。
         */
        aria-controls={listId}
        icon={<CaretRight className={styles.chevron} size={13} />}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? '收起各次记录' : `展开这 ${count} 次的标识与时刻`}
      </Button>
      {/*
       * 各次记录**一直在场**，收起时靠 `grid-template-rows: 0fr` 压到 0 高。
       *
       * 从前它是条件渲染的，于是展开那一下箭头在转、这一段直接蹦出来——同一个动作
       * 一半有过渡一半没有。要让收合两个方向都走得完，这一段就必须在两个状态里都在，
       * 否则收起的那一帧内容先消失，高度没有中间态可插值。
       *
       * 代价是这几行 DOM 常驻：一组失败记录至多几条，摊得起。**`inert` 而不是
       * `hidden`**——`hidden` 等价 `display: none`，高度一下归零，过渡当场作废；
       * `inert` 只把它从读屏与 Tab 序列里摘掉，盒子还在。
       */}
      <div
        id={listId}
        className={styles.occurrenceBody}
        data-failure-occurrences=""
        {...(open ? {} : { inert: true })}
      >
        <div className={styles.occurrences}>
          {group.runs.map((run) => (
            <OccurrenceRow
              key={`${run.sessionId}:${run.runId}`}
              run={run}
              today={props.today}
              onInspect={() => {
                props.onInspect(run);
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * 其中一次。
 *
 * 「查看详情」在这里是 `text` 按钮：**它是次要动作**。此前它是一枚实边框按钮，
 * 视觉权重压过了失败类型本身——而用户先要知道"炸的是什么"，才谈得上要不要点进去。
 */
function OccurrenceRow(props: { run: RunRecord; today: number; onInspect: () => void }) {
  const run = props.run;
  return (
    <div
      className={styles.occurrence}
      data-failed-run=""
      data-run-id={run.runId}
      data-session-id={run.sessionId}
    >
      <RunIdChip runId={run.runId} />
      <span
        className={styles.occurrenceTime}
        data-run-at={run.finishedAt === undefined ? '' : String(run.finishedAt)}
      >
        {/* **没记下来就说没记下来**，不拿"现在"顶上。 */}
        {run.finishedAt === undefined ? '无时间记录' : timeTextOf(run.finishedAt, props.today)}
      </span>
      <Button type="text" size="small" data-inspect-run={run.runId} onClick={props.onInspect}>
        查看详情
      </Button>
    </div>
  );
}

/** 一组头上那行小字：这一组最近一次在什么时候、前后跨了多久。 */
function metaTextOf(group: FailureGroup, today: number): string {
  if (group.lastAt === undefined) {
    // 老服务端的帧不带时刻。**如实说没有**，不拿"现在"顶上。
    return group.runs.length === 1 ? '无结束时间' : '多次记录均无时间，无法确定顺序';
  }
  const latest = `最近一次 ${timeTextOf(group.lastAt, today)}`;
  if (group.spanMs === undefined) {
    return group.runs.length === 1 ? latest : `${latest}；其余记录无时间`;
  }
  /*
   * **跨度是这一列真正要回答的问题**：「连着炸三次」与「三天里各炸一次」的处置
   * 完全不同，而只摆一串时刻的话，那个判断得靠用户自己心算。
   */
  return `${latest}；${group.runs.length} 次前后跨 ${spanTextOf(group.spanMs)}`;
}

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

function spanTextOf(ms: number): string {
  if (ms < MS_PER_MINUTE) {
    return `${Math.max(1, Math.round(ms / 1_000))} 秒`;
  }
  if (ms < MS_PER_HOUR) {
    return `${Math.round(ms / MS_PER_MINUTE)} 分钟`;
  }
  if (ms < MS_PER_DAY) {
    return `${Math.round(ms / MS_PER_HOUR)} 小时`;
  }
  return `${Math.round(ms / MS_PER_DAY)} 天`;
}
