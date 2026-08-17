import { Flex, Tag, Typography } from 'antd';
import { Check, ChevronRight, Loader } from 'lucide-react';

import { processState } from './ProcessCard.js';
import { ProcessShell } from './ProcessShell.js';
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
      attrs={{ 'data-task-list': String(props.rows.length) }}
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
 */
const ASSIGNEE_LABELS: Readonly<Record<string, string>> = {
  job: '后台作业',
  subagent: '子代理',
  member: '团队成员',
  user: '待你处理',
};

/** 受阻卡在什么上。同样不透明，同样认不出就原样显示。 */
const BLOCKED_LABELS: Readonly<Record<string, string>> = {
  'awaiting-user': '等你回复',
  'awaiting-approval': '等待审批',
  'awaiting-dependency': '等依赖',
};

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
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
      {...(assignee === undefined ? {} : { 'data-assignee': assignee })}
      {...(row.blockedKind === undefined ? {} : { 'data-blocked': row.blockedKind })}
      {...(row.focused === true ? { 'data-work-focus': 'true' } : {})}
    >
      <span className={styles.taskMark} aria-hidden="true">
        {done ? <Check size={13} /> : <Loader size={13} className={styles.spin ?? ''} />}
      </span>
      <Typography.Text className={styles.taskTitle ?? ''} ellipsis={false}>
        {row.preview ?? row.text ?? row.id}
      </Typography.Text>
      {assignee === undefined ? null : (
        <Tag variant="filled" className={styles.taskTag ?? ''}>
          {ASSIGNEE_LABELS[assignee] ?? assignee}
        </Tag>
      )}
      {row.blockedKind === undefined ? null : (
        <Tag variant="filled" className={styles.taskTag ?? ''}>
          {BLOCKED_LABELS[row.blockedKind] ?? row.blockedKind}
        </Tag>
      )}
      {row.status === undefined ? null : (
        <Typography.Text type="secondary" className={styles.taskState ?? ''}>
          {processState(row.status)}
        </Typography.Text>
      )}
      <ChevronRight size={14} className={styles.taskChevron ?? ''} aria-hidden="true" />
    </Flex>
  );
}
