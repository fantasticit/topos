import { Input, Segmented } from 'antd';
import type { ReactNode } from 'react';

import { AutomationField } from './AutomationField.js';
import type {
  AutomationCalendarUnit,
  AutomationDraft,
  AutomationIntervalUnit,
  AutomationIssue,
  AutomationIssueField,
  AutomationTriggerKind,
} from './automation-draft.js';
import { cx } from './cx.js';
import styles from './automation-editor.module.css';

type IssueOf = (field: AutomationIssueField) => AutomationIssue | undefined;
type Patch = (patch: Partial<AutomationDraft>) => void;

/**
 * **执行频率**：三种形态，形状取自任务文档的 `AutomationTrigger`，一格不多一格不少。
 *
 * ## 三个页签共用一份草稿
 *
 * 时刻（时:分）是周期与单次两档共用的那一格——切页签时用户已经填的时刻不该丢。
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
  return (
    <div className={cx(styles.section)} data-automation-schedule={value.triggerKind}>
      <AutomationField label="执行频率">
        <Segmented
          value={value.triggerKind}
          options={[
            { value: 'calendar', label: <span data-automation-trigger-tab="calendar">周期</span> },
            {
              value: 'interval',
              label: <span data-automation-trigger-tab="interval">按间隔</span>,
            },
            { value: 'once', label: <span data-automation-trigger-tab="once">单次</span> },
          ]}
          onChange={(next) => {
            onPatch({ triggerKind: next as AutomationTriggerKind });
          }}
        />
      </AutomationField>
      <TriggerBody value={value} issueOf={issueOf} onPatch={onPatch} />
    </div>
  );
}

function TriggerBody(props: { value: AutomationDraft; issueOf: IssueOf; onPatch: Patch }) {
  const { value, issueOf, onPatch } = props;
  if (value.triggerKind === 'interval') {
    return <IntervalFields value={value} issueOf={issueOf} onPatch={onPatch} />;
  }
  if (value.triggerKind === 'once') {
    return (
      <>
        <AutomationField
          label="执行日期"
          hint="这条任务只执行一次。"
          issue={issueOf('onceDate')}
          className={cx(styles.narrow)}
        >
          <Input
            data-automation-once-date="true"
            aria-label="执行日期"
            placeholder="2026-03-01"
            value={value.onceDate}
            onChange={(event) => {
              onPatch({ onceDate: event.currentTarget.value });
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
      <AutomationField label="重复方式">
        <Segmented
          value={value.calendarUnit}
          options={[
            { value: 'daily', label: <span data-automation-cadence="daily">每天</span> },
            { value: 'weekly', label: <span data-automation-cadence="weekly">每周</span> },
            { value: 'monthly', label: <span data-automation-cadence="monthly">每月</span> },
          ]}
          onChange={(next) => {
            onPatch({ calendarUnit: next as AutomationCalendarUnit });
          }}
        />
      </AutomationField>
      {value.calendarUnit === 'weekly' ? (
        <AutomationField label="星期" issue={issueOf('weekday')}>
          <Segmented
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
          className={cx(styles.narrow)}
        >
          <Input
            data-automation-day-of-month="true"
            aria-label="每月的日期"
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
      <AutomationField
        label="间隔"
        issue={issueOf('intervalEvery')}
        className={cx(styles.rowItem, styles.narrow)}
      >
        <Input
          data-automation-interval-every="true"
          aria-label="间隔"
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
 * 时:分。**周期与单次两档共用这一格**，因此它单独成一个部件。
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
    <div className={cx(styles.row)}>
      <AutomationField
        label="小时"
        issue={issueOf('hour')}
        className={cx(styles.rowItem, styles.narrow)}
      >
        <Input
          data-automation-hour="true"
          aria-label="小时"
          value={value.hour}
          onChange={(event) => {
            onPatch({ hour: event.currentTarget.value });
          }}
        />
      </AutomationField>
      <AutomationField
        label="分钟"
        hint="按下方所选时区的本地时间执行。"
        issue={issueOf('minute')}
        className={cx(styles.rowItem, styles.narrow)}
      >
        <Input
          data-automation-minute="true"
          aria-label="分钟"
          value={value.minute}
          onChange={(event) => {
            onPatch({ minute: event.currentTarget.value });
          }}
        />
      </AutomationField>
    </div>
  );
}
