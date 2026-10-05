/**
 * `subagent.report` 这条**会话事件**的投影规则（D1/D2/D3）。
 *
 * **别与协议里那个同名的搞混**：`@topos/core/protocol` 的 `SubagentReportEvent` 是
 * 一条 **agent 事件**（帧流上的，跑完就散）；这里说的是**会话事件**，落进日志、
 * 进模型历史。两者同名不同物，正因如此 core 把会话事件那一份的类型转在
 * `@topos/core/extension` 上而不是主入口——引的人被逼着说清自己要哪一个。
 *
 * 事件的**类型**留在 core（已冻进 v1、已写进历史会话日志），搬过来的只有生产者
 * （`report.ts` 的 `toEvent`）与这条投影规则。
 *
 * **投影只做搬运**：进模型上下文的全文（含包裹说明）由 `renderSubagentReport` 写进
 * 事件的 `text` 字段，这里一个字都不拼。
 */
import type { ModelVisibleProjector, Projection, SubagentReportEvent } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

/** 线上类型。**导出成常量**：注册点与用例引它，不各抄一遍字面量。 */
export const SUBAGENT_REPORT_EVENT = 'subagent.report';

export const projectSubagentReport: ModelVisibleProjector<SubagentReportEvent> = (
  event,
): Projection => ({
  kind: 'message',
  role: 'user',
  content: [{ kind: 'text', text: event.text }],
});

/** 观察面搬运日志里的公开事实；定位符若已写进正文则保留，但不再复制结构化字段。 */
export function subagentReportReplayEntry(event: SubagentReportEvent): ReplayEntryContent {
  return {
    kind: 'subagent-report',
    text: event.text,
    subagentId: event.subagentId,
    status: event.status,
    ...(event.expert === undefined ? {} : { expert: event.expert }),
  };
}
