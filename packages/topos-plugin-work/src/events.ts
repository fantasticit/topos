/**
 * `work.injected` 的**投影规则**（D1/D2/D3）。
 *
 * 事件的**类型**留在 `@topos/core` 的 `session/types.ts`：它已经冻进 v1、已经写进历史
 * 会话日志，搬走等于改一次线上契约（`topos-pluggable-core` 协调裁决一，与
 * `memory.injected` / `compaction.summary` 同一条）。搬过来的只有生产者与投影器。
 *
 * **投影只做搬运**：进模型上下文的全文（含「以下是当前的工作项」这类包裹说明）由
 * `view.ts` 写进事件的 `text` 字段，这里一个字都不拼。凭空拼上去的那一段就是
 * 「模型可见却未被记录」，`fabricatedStrings` 那条契约用例当场红。
 */
import type { ModelVisibleProjector, Projection } from '@topos/core/extension';
import type { WorkInjectedEvent } from '@topos/core';
import type { ReplayEntryContent } from '@topos/core/observability';

/** 线上类型。**导出成常量**：注册点与用例引它，不各抄一遍字面量。 */
export const WORK_INJECTED_EVENT = 'work.injected';

export const projectWorkInjected: ModelVisibleProjector<WorkInjectedEvent> = (
  event,
): Projection => ({
  kind: 'message',
  role: 'user',
  content: [{ kind: 'text', text: event.text }],
});

/** 观察面只搬运事件里已经持久化的字段；字段解释归 Work owner。 */
export function workInjectedReplayEntry(event: WorkInjectedEvent): ReplayEntryContent {
  return {
    kind: 'work',
    text: event.text,
    ...(event.workIds === undefined ? {} : { workIds: event.workIds }),
  };
}
