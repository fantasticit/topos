import { Tooltip } from 'antd';

import { missedRunsNoticeOf, type AutomationTaskView } from '../model/automation-view.js';
import styles from './automation-pane.module.css';

/**
 * 一条任务在卡片与抽屉上的**几行事实**。
 *
 * 从 `AutomationPane` 里拆出来的，不是新造的一层：那个文件早就顶穿了 500 行的硬顶
 * （它头上那条 `eslint-disable max-lines` 就是这件事的登记），而"错过了几次"这一块
 * 又不是一行事实——它要自己一段话、自己的调子。往那个文件里硬塞是把已经欠的账
 * 再借一笔。
 */
export function AutomationFact(props: { readonly label: string; readonly value: string }) {
  return (
    <div className={styles.fact}>
      <dt className={styles.factLabel}>{props.label}</dt>
      <Tooltip title={props.value} placement="topLeft" mouseEnterDelay={0.45}>
        <dd className={styles.factValue}>{props.value}</dd>
      </Tooltip>
    </div>
  );
}

/**
 * **「应用未运行期间错过了几次」。**
 *
 * ## 它不是 `.facts` 里的一行
 *
 * 那几行说的是这条任务**长什么样**（什么时候跑、跑在哪个时区、下一次是什么时候），
 * 它们始终为真；这一段说的是**已经发生过、而且不会被补上的一件事**。摆进那张两列
 * 的表里，一是被 `.factValue` 的单行省略号切掉（那句话说不完整就等于没说），
 * 二是让一条坏消息与五条常态长得一模一样。
 *
 * ## 四种处境，两种呈现
 *
 * `missedRunsNoticeOf` 交回 `null` 的两种（**整格缺席**与 `count: 0`）在屏幕上都是
 * "什么都没有"，理由写在那个函数上：一个是我们答不出来，一个是没什么可说的，
 * 而两者都不该被画成一句凭空的好消息。
 *
 * 剩下两种（确数 / 至少）落在 `data-automation-missed` 上，用例按它区分——那一格
 * 也是"这一块此刻在说哪一种话"唯一的机检点。
 */
export function AutomationMissedNote(props: {
  readonly task: AutomationTaskView;
  /** 抽屉里那一份**不带下边距**：那一层的间距由容器的 `gap` 出，两边都出就是双倍。 */
  readonly flush?: boolean;
}) {
  const notice = missedRunsNoticeOf(props.task.missedRuns, props.task.timeZone);
  if (notice === null) {
    return null;
  }
  return (
    <p
      className={props.flush === true ? styles.missedFlush : styles.missed}
      data-tone="amber"
      data-automation-missed={notice.bound}
      data-automation-missed-count={String(notice.count)}
    >
      {notice.text}
    </p>
  );
}
