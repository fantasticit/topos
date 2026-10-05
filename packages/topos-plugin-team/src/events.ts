/**
 * `member.wakeup` 的**投影规则**（D1/D2/D3）。
 *
 * 事件的**类型**留在 core（协议次版本 15 引入，已冻进 v1、已写进历史会话日志，
 * 搬走等于改一次线上契约）。搬过来的只有生产者（`member-claim.ts` 的
 * `memberWakeupEvent`）与这条投影规则。
 *
 * **投影只做搬运**：进模型上下文的全文——包括那句「结论不在这条通知里，用
 * `blackboard_read` 按 topic 去取」的包裹说明——由 `memberWakeupTextOf` 写进事件的
 * `text` 字段，这里一个字都不拼。凭空拼上去的那一段就是「模型可见却未被记录」。
 */
import type { MemberWakeupEvent, ModelVisibleProjector, Projection } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

/** 线上类型。**导出成常量**：注册点与用例引它，不各抄一遍字面量。 */
export const MEMBER_WAKEUP_EVENT = 'member.wakeup';

export const projectMemberWakeup: ModelVisibleProjector<MemberWakeupEvent> = (
  event,
): Projection => ({
  kind: 'message',
  role: 'user',
  content: [{ kind: 'text', text: event.text }],
});

/** 观察面逐项搬运已落盘的成员通知；不解析正文，也不补造团队状态。 */
export function memberWakeupReplayEntry(event: MemberWakeupEvent): ReplayEntryContent {
  return {
    kind: 'member-wakeup',
    text: event.text,
    member: event.member,
    workItemId: event.workItemId,
    status: event.status,
  };
}
