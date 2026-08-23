import type { ReactNode } from 'react';

import type { AutomationIssue } from './automation-draft.js';
import { cx } from './cx.js';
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
