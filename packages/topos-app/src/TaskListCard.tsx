import { Flex, Tag, Typography } from 'antd';
import { Check, CircleAlert, Loader, TriangleAlert } from 'lucide-react';

import { processState } from './ProcessCard.js';
import { ProcessShell } from './ProcessShell.js';
import { assigneeToneOf, taskToneOf } from './agent-identity.js';
import { MentionText } from './MentionText.js';
import { isDoneStatus, TASK_LIST_LABEL } from './process-names.js';
import { cx } from './cx.js';
import type { GuiRow } from './transcript-model.js';
import styles from './process-card.module.css';

/**
 * 一张卡装下**整份任务列表**。
 *
 * 此前每一项各占一张卡，十条任务就是十张卡堆在转录里——那不是列表，是碎片。
 * 只要还有一项没干完就展开：清单的用处正是在事情做着的时候看得见。
 */
export function TaskListCard(props: { rows: readonly GuiRow[] }) {
  const running = props.rows.some((row) => !isDoneStatus(row.status));
  return (
    <ProcessShell
      defaultOpen={running}
      title={TASK_LIST_LABEL}
      icon={<TaskListIcon running={running} />}
      state={`${props.rows.filter((row) => isDoneStatus(row.status)).length}/${props.rows.length}`}
      attrs={{ 'data-task-list': String(props.rows.length), 'data-tone': 'green' }}
    >
      <Flex vertical gap={2}>
        {props.rows.map((row) => (
          <TaskItem key={row.id} row={row} />
        ))}
      </Flex>
    </ProcessShell>
  );
}

function TaskListIcon(props: { running: boolean }) {
  return props.running ? <Loader size={14} className={styles.spin ?? ''} /> : <Check size={14} />;
}

/**
 * **谁在干**的标签。
 *
 * `self` 不标：那是缺省，处处标一遍等于处处没标。其余几类各自是一句用户真的需要
 * 知道的话——尤其 `job`：那是一件**正在后台跑着**的事，不标出来的话它和一条 agent
 * 顺手记下的清单项在屏幕上完全一样。
 *
 * 认不出的分类**原样显示**：`assignee` 在协议里是不透明字符串，将来长出新值时
 * 一个陌生的词比一个被吞掉的状态强得多。
 *
 * ## 为什么这里有**两套**键
 *
 * 运行时把 `subagent` / `member` 两支执行者改成了**带命名空间的信封**
 * （`topos-pluggable-core` D5：它们的实现搬去了 `@topos/plugin-subagent` /
 * `-team`，工作项那一块不再认识它们）。线上那个字段现在取的是**派发键**，
 * 于是新写入的项报 `topos.subagent` / `topos.team.member`。
 *
 * 裸的 `subagent` / `member` **必须留着**：`<ws>/work/` 里那些改造之前落盘的项
 * 仍然带着旧形状，重放它们时报出来的就是旧值。少了这两行的现象不是崩，是那些项的
 * 标签从"子代理"退回一个英文枚举——而那正是这张表存在的理由。
 */
const ASSIGNEE_LABELS: Readonly<Record<string, string>> = {
  job: '后台作业',
  'topos.subagent': '子代理',
  'topos.team.member': '团队成员',
  // 改造之前落盘的那些项报的是裸值，见上。
  subagent: '子代理',
  member: '团队成员',
  user: '待处理',
};

/** 受阻卡在什么上。同样不透明，同样认不出就原样显示。 */
const BLOCKED_LABELS: Readonly<Record<string, string>> = {
  'awaiting-user': '待回复',
  'awaiting-approval': '等待审批',
  'awaiting-dependency': '等待依赖',
};

/**
 * 一项**当下是什么样**：干完了打勾、跑着的转圈、受阻的举一个惊叹号、失败的举一个
 * 圆圈叹号。此前只有"勾 / 转圈"两种——受阻和失败都长得像"还在跑"，而它们恰恰是
 * 唯二需要人插手的两档。
 */
function TaskMark(props: { status: string | undefined; done: boolean }) {
  if (props.status === 'blocked') {
    return <TriangleAlert size={13} />;
  }
  if (props.status === 'failed') {
    return <CircleAlert size={13} />;
  }
  return props.done ? <Check size={13} /> : <Loader size={13} className={styles.spin ?? ''} />;
}

function TaskItem(props: { row: GuiRow }) {
  const row = props.row;
  const done = isDoneStatus(row.status);
  const assignee = row.assignee === undefined || row.assignee === 'self' ? undefined : row.assignee;
  return (
    <Flex
      align="center"
      gap={8}
      className={cx(styles.task, done ? styles.taskDone : undefined)}
      data-row="task"
      data-task={row.id}
      data-status={row.status}
      data-tone={taskToneOf(row.status)}
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
      {...(assignee === undefined ? {} : { 'data-assignee': assignee })}
      {...(row.blockedKind === undefined ? {} : { 'data-blocked': row.blockedKind })}
      {...(row.focused === true ? { 'data-work-focus': 'true' } : {})}
    >
      <span className={styles.taskMark} aria-hidden="true">
        <TaskMark status={row.status} done={done} />
      </span>
      <Typography.Text className={styles.taskTitle ?? ''} ellipsis={false}>
        <MentionText text={row.preview ?? row.text ?? row.id} />
      </Typography.Text>
      {assignee === undefined ? null : (
        <Tag variant="filled" className={styles.taskTag ?? ''} data-tone={assigneeToneOf(assignee)}>
          {ASSIGNEE_LABELS[assignee] ?? assignee}
        </Tag>
      )}
      {row.blockedKind === undefined ? null : (
        <Tag variant="filled" className={styles.taskTag ?? ''} data-tone="amber">
          {BLOCKED_LABELS[row.blockedKind] ?? row.blockedKind}
        </Tag>
      )}
      {row.status === undefined ? null : (
        <Typography.Text type="secondary" className={styles.taskState ?? ''}>
          {processState(row.status)}
        </Typography.Text>
      )}
    </Flex>
  );
}
