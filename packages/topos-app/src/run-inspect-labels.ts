/**
 * 归属推断那几档告警的**中文说法**。
 *
 * ## 为什么措辞在这一侧
 *
 * design D6：折叠（"日志里发生过什么"）在 core，措辞在宿主 / 客户端。core 因此只给
 * `RunInspectIssue` 这三个码，一个字的中文都不带。把码直接拼进中文句子的下场是用户
 * 读到「日志第 12 条上归属推断遇到了 overlapping」——半句中文半句实现细节，而那个
 * 英文词恰恰是他最需要看懂的部分。
 *
 * ## 为什么是全量 `Record` 而不是 `Partial` 或 `switch`
 *
 * 与 `@topos/doctor` 的 `SOURCE_LABELS` 同一条规矩：**新增一档时编译当场红**。留一个
 * `?? issue` 的兜底分支，新增的那一档就会悄悄漏出英文码，而屏幕上那句话看着毫无破绽。
 */
import type { RunInspectIssue } from '@topos/core/observability';
import type { RunStatus } from '@topos/core/protocol';

/**
 * 运行终态说成中文。**码只留在 `data-*` 上给机器读**（design D6）。
 *
 * 住在这里而不是某个组件的私有常量：失败清单与回放两处都要说这句话，各抄一份的
 * 下场是同一个终态在两页上叫两个名字——那是最没有必要的那种分叉。
 *
 * 写成 `Record<RunStatus, …>`：协议加第七态而这里忘了登记，编译当场红。
 */
export const RUN_STATUS_LABELS: Readonly<Record<RunStatus, string>> = {
  ok: '成功',
  error: '错误',
  interrupted: '中断',
  max_turns: '轮数用尽',
  truncated: '输出截断',
  unknown_stop: '未知原因',
};

export const RUN_INSPECT_ISSUE_LABELS: Readonly<Record<RunInspectIssue, string>> = {
  unsettled: '本次运行没有配对的结束记录（历史日志，或运行未完成 / 进程中途退出）',
  reopened: '同一运行标识出现多次，此处仅取最近一段',
  overlapping: '该段中混有其他运行的记录，段内数据可能不准确',
  'child-unsettled': '派生会话中有一份未记录用量，合计值为下界',
};
