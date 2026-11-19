import { Segmented } from 'antd';
import { Input } from '@topos/ui/controls.js';
import type { ReactNode } from 'react';

import { cx } from '@topos/ui/shared/lib/cx.js';
import type {
  AutomationCalendarUnit,
  AutomationDraft,
  AutomationIntervalUnit,
  AutomationIssue,
  AutomationIssueField,
} from '../model/automation-draft.js';
import { AutomationDate, AutomationField } from './AutomationField.js';
import styles from './automation-editor.module.css';

type IssueOf = (field: AutomationIssueField) => AutomationIssue | undefined;
type Patch = (patch: Partial<AutomationDraft>) => void;

/**
 * **执行频率**：一排五档，形状取自任务文档的 `AutomationTrigger`，一格不多一格不少。
 *
 * ## 为什么是一排而不是两排
 *
 * 数据上确实是两层（`triggerKind` 是周期 / 按间隔 / 单次，`calendarUnit` 是每天 / 每周
 * / 每月），而此前界面照抄了这两层：先选「周期」，再选「每天」。**那是数据结构的形状，
 * 不是用户脑子里的形状**——他想的是"每天跑一次"，不是"这是一条周期任务，周期单位是天"。
 * 两排的代价还不止一次多余的点击：「周期」与「按间隔」这两个词要用户自己想明白差别，
 * 而摊平之后「每天 / 每周 / 每月 / 按间隔 / 单次」自己就说清了。
 *
 * 摊平**只在控件这一层**：交出去的仍是那两个字段，任务文档一个字节都没变。
 *
 * ## 三档共用一份草稿
 *
 * 时刻（时:分）是周期与单次两档共用的那一格——切档时用户已经填的时刻不该丢。
 * 而**校验只看当前那一档**（`automationIssuesOf`）：藏起来那一档里的值挡着保存，
 * 会变成一个用户找不到出口的死表单。
 *
 * ## 相位锚点这一格用户不填
 *
 * `IntervalTrigger` 上还有一个 `anchorEpochMs`。它是**绝对时间线上的一个点**，
 * 界面在保存时把它定成"严格晚于此刻的那一格网格点"——理由与代价写在
 * `automation-time.ts` 的 `nextAnchorEpochMs` 上。让用户填它只会得到一个他答不出、
 * 也不该被问到的问题。
 */
export function AutomationSchedule(props: {
  value: AutomationDraft;
  issueOf: IssueOf;
  onPatch: Patch;
}) {
  const { value, issueOf, onPatch } = props;
  const current = value.triggerKind === 'calendar' ? value.calendarUnit : value.triggerKind;
  return (
    <div className={cx(styles.section)} data-automation-schedule={value.triggerKind}>
      <AutomationField label="执行频率">
        <Segmented
          className={cx(styles.frequency)}
          value={current}
          options={[
            { value: 'daily', label: <span data-automation-cadence="daily">每天</span> },
            { value: 'weekly', label: <span data-automation-cadence="weekly">每周</span> },
            { value: 'monthly', label: <span data-automation-cadence="monthly">每月</span> },
            {
              value: 'interval',
              label: <span data-automation-trigger-tab="interval">按间隔</span>,
            },
            { value: 'once', label: <span data-automation-trigger-tab="once">单次</span> },
          ]}
          onChange={(next) => {
            onPatch(frequencyPatch(String(next)));
          }}
        />
      </AutomationField>
      <TriggerBody value={value} issueOf={issueOf} onPatch={onPatch} />
    </div>
  );
}

/** 一排五档 → 那两个字段。摊平只在控件这一层，任务文档的形状没变。 */
function frequencyPatch(picked: string): Partial<AutomationDraft> {
  if (picked === 'interval' || picked === 'once') {
    return { triggerKind: picked };
  }
  return { triggerKind: 'calendar', calendarUnit: picked as AutomationCalendarUnit };
}

function TriggerBody(props: { value: AutomationDraft; issueOf: IssueOf; onPatch: Patch }) {
  const { value, issueOf, onPatch } = props;
  if (value.triggerKind === 'interval') {
    return <IntervalFields value={value} issueOf={issueOf} onPatch={onPatch} />;
  }
  if (value.triggerKind === 'once') {
    return (
      <>
        <AutomationField label="执行日期" hint="这条任务只执行一次。" issue={issueOf('onceDate')}>
          <AutomationDate
            hook="data-automation-once-date"
            label="执行日期"
            value={value.onceDate}
            onPick={(next) => {
              onPatch({ onceDate: next });
            }}
          />
        </AutomationField>
        <TimeOfDayFields value={value} issueOf={issueOf} onPatch={onPatch} />
      </>
    );
  }
  return <CalendarFields value={value} issueOf={issueOf} onPatch={onPatch} />;
}

const WEEKDAY_LABELS: readonly string[] = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function CalendarFields(props: { value: AutomationDraft; issueOf: IssueOf; onPatch: Patch }) {
  const { value, issueOf, onPatch } = props;
  return (
    <>
      {value.calendarUnit === 'weekly' ? (
        <AutomationField label="星期" issue={issueOf('weekday')}>
          <Segmented
            className={cx(styles.frequency)}
            value={value.weekday}
            options={WEEKDAY_LABELS.map((label, index) => ({
              value: index,
              label: <span data-automation-weekday={String(index)}>{label}</span>,
            }))}
            onChange={(next) => {
              onPatch({ weekday: Number(next) });
            }}
          />
        </AutomationField>
      ) : null}
      {value.calendarUnit === 'monthly' ? (
        <AutomationField
          label="每月的日期"
          hint="没有这一天的月份将整月不执行。"
          issue={issueOf('dayOfMonth')}
        >
          <Input
            data-automation-day-of-month="true"
            aria-label="每月的日期"
            className={cx(styles.narrow)}
            value={value.dayOfMonth}
            onChange={(event) => {
              onPatch({ dayOfMonth: event.currentTarget.value });
            }}
          />
        </AutomationField>
      ) : null}
      <TimeOfDayFields value={value} issueOf={issueOf} onPatch={onPatch} />
    </>
  );
}

function IntervalFields(props: { value: AutomationDraft; issueOf: IssueOf; onPatch: Patch }) {
  const { value, issueOf, onPatch } = props;
  return (
    <div className={cx(styles.row)}>
      <AutomationField label="间隔" issue={issueOf('intervalEvery')} className={cx(styles.rowItem)}>
        <Input
          data-automation-interval-every="true"
          aria-label="间隔"
          className={cx(styles.narrow)}
          value={value.intervalEvery}
          onChange={(event) => {
            onPatch({ intervalEvery: event.currentTarget.value });
          }}
        />
      </AutomationField>
      <AutomationField
        label="单位"
        hint="按固定的时间长度重复执行，起算时刻由系统在保存时对齐，无需您指定。"
        className={cx(styles.rowItem)}
      >
        <Segmented
          value={value.intervalUnit}
          options={[
            { value: 'minutes', label: <span data-automation-interval-unit="minutes">分钟</span> },
            { value: 'hours', label: <span data-automation-interval-unit="hours">小时</span> },
          ]}
          onChange={(next) => {
            onPatch({ intervalUnit: next as AutomationIntervalUnit });
          }}
        />
      </AutomationField>
    </div>
  );
}

/**
 * 时刻。**周期与单次两档共用这一格**，因此它单独成一个部件。
 *
 * 两个数字摆在一个冒号两边，读起来就是钟面上的那个时刻；拆成「小时」「分钟」两格
 * 带标题的表单行，用户要自己把它们拼回去，而那两行还各占一段高度。读屏那一侧
 * 由两个 `aria-label` 管，它们与拆开时是同一对名字。
 *
 * 用文本框而不是数字框：数字框会把 `24` 悄悄夹回 `23`，于是用户敲错了却什么反馈都没有
 * ——而当场的反馈正是这一页要提供的东西。
 */
function TimeOfDayFields(props: {
  value: AutomationDraft;
  issueOf: IssueOf;
  onPatch: Patch;
}): ReactNode {
  const { value, issueOf, onPatch } = props;
  return (
    <AutomationField label="时刻" hint="按下方所选时区的本地时间执行。">
      <div className={cx(styles.clock)}>
        <Input
          data-automation-hour="true"
          aria-label="小时"
          className={cx(styles.clockPart)}
          value={value.hour}
          onChange={(event) => {
            onPatch({ hour: event.currentTarget.value });
          }}
        />
        <span aria-hidden="true">:</span>
        <Input
          data-automation-minute="true"
          aria-label="分钟"
          className={cx(styles.clockPart)}
          value={value.minute}
          onChange={(event) => {
            onPatch({ minute: event.currentTarget.value });
          }}
        />
      </div>
      <AutomationIssues issueOf={issueOf} />
    </AutomationField>
  );
}

/** 时与分各自那条反馈。两格共用一格标题，因此反馈也在同一处摆出来。 */
function AutomationIssues(props: { issueOf: IssueOf }): ReactNode {
  const hour = props.issueOf('hour');
  const minute = props.issueOf('minute');
  return (
    <>
      {hour === undefined ? null : (
        <span className={cx(styles.issue)} role="alert" data-automation-issue="hour">
          {hour.message}
        </span>
      )}
      {minute === undefined ? null : (
        <span className={cx(styles.issue)} role="alert" data-automation-issue="minute">
          {minute.message}
        </span>
      )}
    </>
  );
}
