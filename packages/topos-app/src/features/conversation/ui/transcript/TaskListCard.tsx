import { Flex, Tag, Tooltip, Typography } from 'antd';
import { Check, CircleNotch, Warning, WarningCircle } from '@phosphor-icons/react';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { workTitleOf } from '@/features/conversation/model/transcript/transcript-work.js';
import { processState } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { ProcessShell } from '@/features/conversation/ui/transcript/ProcessShell.js';
import styles from '@/features/conversation/ui/transcript/process-card.module.css';
import { assigneeToneOf, taskToneOf } from '@/shared/lib/agent-identity.js';
import { cx } from '@/shared/lib/cx.js';
import {
  TASK_LIST_LABEL,
  assigneeLabelOf,
  blockedReasonLabelOf,
  isDoneStatus,
} from '@/shared/lib/process-names.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { MentionText } from '@/shared/ui/MentionText.js';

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
          // 整份清单一起传下去：受阻那一格要拿被等那一项的标识回查它自己的标题。
          <TaskItem key={row.id} row={row} rows={props.rows} />
        ))}
      </Flex>
    </ProcessShell>
  );
}

function TaskListIcon(props: { running: boolean }) {
  return props.running ? (
    <CircleNotch size={14} className={styles.spin ?? ''} />
  ) : (
    <Check size={14} />
  );
}

/*
 * `assignee` 该不该标、标成哪句话，走 `process-names.ts` 的 `assigneeLabelOf`——
 * `ActiveDock.tsx`（活跃条目浮坞）需要判同一件事，两处从同一个函数读，判据与
 * 措辞都不会漂移。见那份文件里这个函数上方的说明。
 */

/*
 * 受阻那张四档词表**住在 `process-names.ts`**（`blockedReasonLabelOf`）。搬走的理由与
 * `ASSIGNEE_LABELS` 那次逐字相同：团队活动面板的成员卡是第二个消费者，抄一份的结局
 * 是两处显示的词漂移而两处都不报错。
 */

/**
 * 受阻标签上那句话。
 *
 * 光一个「等待依赖」只答了"为什么停着"，没答"停在谁身上"——而用户此刻唯一要判断的
 * 就是该去推哪一项。`blockedRef` 里正躺着那一项的标识（`transcript-work.ts` 从
 * `blocked.ref` 取来），此前一路投影到 `data-blocked-ref` 就再无下文。
 *
 * **摆的是那一项的标题，不是它的标识**：工作项标识按协议是不透明串，印在卡上就是
 * 本仓修过两次的那个毛病（`rules/user-facing-copy.md`）。回查走 `workTitleOf`——
 * 与工具卡摘要同一个函数，两处不会各写一套而对不上。措辞与活跃条目浮坞那一格
 * （`ActiveDock.tsx` 的 `dependsTextOf`）同一副引号。
 *
 * **只有等依赖这一档回查**：另外三档的 `ref` 分别是一次请求、一次审批与一个资源名
 * （`plugin-work` 的 `BlockReason`），压根不是树上的工作项，拿去回查会把一个不相干的
 * 标题贴上去。
 *
 * **查不到就退回原来那句**：被等的那一项可能不在这份清单里（由成员卡代表、或落在
 * 另一段）。少说一句好过摆一串给模型看的字符。
 */
function blockedLabelOf(rows: readonly GuiRow[], row: GuiRow): string | undefined {
  const kind = row.blockedKind;
  const fallback = blockedReasonLabelOf(kind);
  if (kind === undefined || fallback === undefined) {
    return undefined;
  }
  if (kind !== 'awaiting-dependency' || row.blockedRef === undefined) {
    return fallback;
  }
  const title = workTitleOf(rows, row.blockedRef);
  // 回查到的是**另一条工作项的标题**，它在下面当可见正文渲染——与同文件那两个字符串
  // 口子同一种泄漏，此前只收了那两个、漏了这一处（独立评审点名）。
  return title === undefined || title === '' ? fallback : `等待「${mentionPlainText(title)}」`;
}

/**
 * 一项**当下是什么样**：干完了打勾、跑着的转圈、受阻的举一个惊叹号、失败的举一个
 * 圆圈叹号。此前只有"勾 / 转圈"两种——受阻和失败都长得像"还在跑"，而它们恰恰是
 * 唯二需要人插手的两档。
 */
function TaskMark(props: { status: string | undefined; done: boolean }) {
  if (props.status === 'blocked') {
    return <Warning size={13} />;
  }
  if (props.status === 'failed') {
    return <WarningCircle size={13} />;
  }
  return props.done ? <Check size={13} /> : <CircleNotch size={13} className={styles.spin ?? ''} />;
}

function TaskItem(props: { row: GuiRow; rows: readonly GuiRow[] }) {
  const row = props.row;
  const title = row.preview ?? row.text ?? row.id;
  const done = isDoneStatus(row.status);
  const assigneeLabel = assigneeLabelOf(row.assignee);
  const assignee = assigneeLabel === undefined ? undefined : row.assignee;
  const blockedLabel = blockedLabelOf(props.rows, row);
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
       * `w1` 这种东西当名词用（`rules/user-facing-copy.md`）。
       *
       * **屏幕上那句话由 `blockedLabelOf` 拿它回查标题**（同一行，标签那一格）；这个
       * 属性本身是给用例与后续的依赖连线定位用的，不是给人读的。活动面板不读它——
       * 那一侧走的是树上的 `blocked.ref`（`active-dock.ts` 的 `dependencyRefOf`）。
       */
      {...(row.blockedRef === undefined ? {} : { 'data-blocked-ref': row.blockedRef })}
      {...(row.focused === true ? { 'data-work-focus': 'true' } : {})}
    >
      <span className={styles.taskMark} aria-hidden="true">
        <TaskMark status={row.status} done={done} />
      </span>
      {/*
       * **两个只吃字符串的口子也要收**：可见那一层早就走芯片了，而悬浮提示与读屏名
       * 此前抄的是原文——于是同一行字，看得见的那份是芯片、读出来的那份是
       * `@skill{...}`（`mentionPlainText` 的注释点名了这种形态）。
       */}
      <Tooltip title={mentionPlainText(title)} placement="topLeft" mouseEnterDelay={0.45}>
        <Typography.Text className={styles.taskTitle ?? ''} aria-label={mentionPlainText(title)}>
          <MentionText text={title} />
        </Typography.Text>
      </Tooltip>
      {assignee === undefined ? null : (
        <Tag variant="filled" className={styles.taskTag ?? ''} data-tone={assigneeToneOf(assignee)}>
          {assigneeLabel}
        </Tag>
      )}
      {blockedLabel === undefined ? null : (
        <Tag
          variant="filled"
          className={styles.taskTag ?? ''}
          data-tone="amber"
          data-blocked-label=""
        >
          {blockedLabel}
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
