import { DatePicker } from 'antd';
import type { ReactNode } from 'react';

import { cx } from '@topos/ui/shared/lib/cx.js';
import type { AutomationIssue } from '../model/automation-draft.js';
import { pickedDateTextOf, pickerDateOf } from '../model/automation-time.js';
import styles from './automation-editor.module.css';

/**
 * 编辑页上的一格：标题、控件、可选的一句说明、以及**当场的反馈**。
 *
 * 反馈那一段挂着 `data-automation-issue="<字段>"`，用例按它逐条钉住"存储层拒的这一条，
 * 界面上说了没有"。判据落在**那一段在不在**，不落在它写的是哪几个字
 * （`topos/no-presentation-assertion`：断言文案会把一次正常的措辞改进变成一片红）。
 *
 * `role="alert"` 不是装饰：这一段是在用户输入之后才出现的，读屏用户不会主动回到那一格。
 */
export function AutomationField(props: {
  label: string;
  /** 标题后缀「（可选）」。**只用在真能留空的那几格上**。 */
  optional?: boolean;
  /**
   * 这一整格的名字，落成 `data-automation-field="<名字>"`。
   *
   * 给了才有这个属性。它认的是**这一格连同标题与说明的那一整块**，因此用例拿得到
   * "这一格旁边一共说了些什么"——控件自己那个 `data-*` 只认得控件。
   */
  field?: string | undefined;
  hint?: string | undefined;
  issue?: AutomationIssue | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(styles.field, props.className)}
      {...(props.field === undefined ? {} : { 'data-automation-field': props.field })}
    >
      <span className={cx(styles.label)}>
        {props.label}
        {props.optional === true ? <span className={cx(styles.optional)}>（可选）</span> : null}
      </span>
      {props.children}
      {props.hint === undefined ? null : <span className={cx(styles.hint)}>{props.hint}</span>}
      <AutomationIssueText issue={props.issue} />
    </div>
  );
}

/**
 * 一格日期。**三格日期共用这一个**（生效日期、结束日期、单次那一档的执行日期），
 * 好让"日历交出来的东西怎么落进草稿"只有一份实现。
 *
 * ## 为什么是日历而不是文本框
 *
 * 这三格的合法形态只有 `YYYY-MM-DD` 一种，而一个文本框对用户的要求是"猜对我要的格式"
 * ——猜错的下场是一条挡着保存的反馈，而他本来只想指一个日子。日历还顺手答掉了
 * "那一天是星期几""这个月有没有 31 号"，那正是选日期时真正在问的事。
 *
 * ## 它交出来的是**日历上的一天**，不是一个时刻
 *
 * 换算只经 `pickerDateOf` / `pickedDateTextOf` 这一对（民用字段进、民用字段出，
 * 一次都不碰 epoch，理由写在那两个函数上）。这几格与「时区」那一格因此是**互不相干**
 * 的两件事：日子由用户在这里指，那一天按哪里的钟点算由 `task.timeZone` 说了算，
 * 保存前后都不会有任何一层去替它换算。
 *
 * `allowClear` 是必须的：这三格里有两格可以留空，而"清空"在日历上没有别的出口。
 */
export function AutomationDate(props: {
  /** 落成一个 `data-*` 钩子，用例按它认这一格。 */
  hook: string;
  label: string;
  value: string;
  onPick: (next: string) => void;
}) {
  return (
    <DatePicker
      {...{ [props.hook]: 'true' }}
      aria-label={props.label}
      className={cx(styles.date)}
      allowClear
      format="YYYY-MM-DD"
      placeholder="选择日期"
      value={pickerDateOf(props.value)}
      onChange={(next) => {
        props.onPick(pickedDateTextOf(next));
      }}
    />
  );
}

/** 单独摆一条反馈：跨字段的那一条（生效区间的起点晚于终点）不属于任何一格。 */
export function AutomationIssueText(props: { issue?: AutomationIssue | undefined }) {
  if (props.issue === undefined) {
    return null;
  }
  return (
    <span className={cx(styles.issue)} role="alert" data-automation-issue={props.issue.field}>
      {props.issue.message}
    </span>
  );
}
