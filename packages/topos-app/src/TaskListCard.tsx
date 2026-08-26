import { Flex, Tag, Typography } from 'antd';
import { Check, CircleAlert, Loader, TriangleAlert } from 'lucide-react';

import { processState } from './ProcessCard.js';
import { ProcessShell } from './ProcessShell.js';
import { assigneeToneOf, taskToneOf } from './agent-identity.js';
import { MentionText } from './MentionText.js';
import { assigneeLabelOf, isDoneStatus, TASK_LIST_LABEL } from './process-names.js';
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
      attrs={{
        'data-task-list': String(props.rows.length),
        'data-tone': 'green',
        /*
         * 活跃条目浮坞的**卡级**降级锚点。这张卡折叠时，内部每一行的 `data-dock-target`
         * 会跟着卸载（`ProcessShell.tsx` 的 `{open ? content : null}`）——面板找不到
         * 行级锚点时，靠这份清单反查"这一行现在挂在哪张卡上"，滚到卡、把它展开
         * （见 `ActiveDock.tsx` 的降级链，`openspec/changes/topos-active-dock/design.md`
         * 已知口子一节）。挂在这个外层 `attrs` 上是因为它落在 `ProcessShell` 的外层
         * `.card` div——那个节点**不随折叠卸载**，`data-process-open` 与
         * `data-process-toggle` 也在同一个节点上，三者凑一起才够把"找到卡、判断
         * 折没折、点开它"这条链走完。
         */
        'data-dock-card-tasks': props.rows.map((row) => row.id).join(','),
      }}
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

/*
 * `assignee` 该不该标、标成哪句话，走 `process-names.ts` 的 `assigneeLabelOf`——
 * `ActiveDock.tsx`（活跃条目浮坞）需要判同一件事，两处从同一个函数读，判据与
 * 措辞都不会漂移。见那份文件里这个函数上方的说明。
 */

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
  const assigneeLabel = assigneeLabelOf(row.assignee);
  const assignee = assigneeLabel === undefined ? undefined : row.assignee;
  return (
    <Flex
      align="center"
      gap={8}
      className={cx(styles.task, done ? styles.taskDone : undefined)}
      data-row="task"
      data-task={row.id}
      // 活跃条目浮坞按这个属性把面板一行滚到它对应的转录行；挂在这一行自己的节点上，
      // 不是外层的清单卡——见 `openspec/changes/topos-active-dock/design.md` D4。
      data-dock-target={row.id}
      data-status={row.status}
      data-tone={taskToneOf(row.status)}
      data-frozen={String(row.frozen)}
      data-preview={row.preview}
      {...(assignee === undefined ? {} : { 'data-assignee': assignee })}
      {...(row.blockedKind === undefined ? {} : { 'data-blocked': row.blockedKind })}
      /*
       * 「它在等谁」的锚点：等依赖时是被等那一项的标识，等回复 / 等审批时是那次请求的
       * 标识。挂成 `data-*` 而不是印一段正文——它是内部标识，直接甩给用户看等于把
       * `w1` 这种东西当名词用（`rules/user-facing-copy.md`）。消费者是活动面板的依赖
       * 连线：据它反查另一行，屏幕上露出的仍是那一行自己的标题。
       */
      {...(row.blockedRef === undefined ? {} : { 'data-blocked-ref': row.blockedRef })}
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
          {assigneeLabel}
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
