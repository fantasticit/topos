/**
 * 一个**运行私有的命名槽**事件——合成样本，只供本包用例。
 *
 * 压缩要守的性质（全局摘要不读别的运行的私有槽、触发估算算上本运行看得见的槽）与
 * 槽里装的是什么无关。此前样本借的是记忆插件的上下文快照事件，代价是本包为此
 * devDepend 记忆插件：删掉那个插件，本包的用例就编译不过。换成合成槽之后两边解耦，
 * 判据一条没少——它与真实的记忆快照走的是同一条投影形态（`kind: 'slot'` +
 * `audience.runId`）。
 */
import type { ExtensionEvent, Projection } from '@topos/core/extension';

export const RUN_SLOT_EVENT = 'topos-test.run-slot';

export type RunSlotEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof RUN_SLOT_EVENT;
  readonly payload: { readonly runId: string; readonly text: string };
};

export function runSlotEvent(runId: string, text: string): RunSlotEvent {
  return { type: 'extension', extType: RUN_SLOT_EVENT, payload: { runId, text } };
}

/** 只搬运已记录正文；受众限定在写下它的那次运行。 */
export function projectRunSlot(event: RunSlotEvent): Projection {
  return {
    kind: 'slot',
    slot: RUN_SLOT_EVENT,
    role: 'user',
    audience: { runId: event.payload.runId },
    content: event.payload.text.length === 0 ? [] : [{ kind: 'text', text: event.payload.text }],
  };
}
