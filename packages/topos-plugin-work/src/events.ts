/**
 * 每步注入的工作项视图：一条**插件命名空间下的扩展会话事件**（硬切 C4，design §23.3）。
 *
 * 线上类型 `plugin.<pluginKey>.injected`（`./wire/events.ts`），内核不认识它的任何字段。
 * 它进模型靠的是**写入时内联封存的模型投影**（`modelProjection`），不是在线投影器：
 *
 *  - 插件停用、甚至整个包被删，这条事件照样按当初封存的那一份进入模型——「模型可见即
 *    已记录」由事件自己的字节回答，回放结果与插件在不在无关；
 *  - 进模型的全文（含「当前工作项（已裁剪…）」这句包裹说明）由 `view.ts` 写进载荷的
 *    `text`，封存的投影逐字搬运同一段，一个字都不拼。
 *
 * **转录里不出卡**：`uiPresentation` 封存为 `none`——注入是给模型看的上下文，不是一件
 * 发生在对话里的事。观察面（诊断页、轨迹）由 owner 的 `replayEntry` 投影成通用的
 * `presented` 条目；owner 缺席时降为通用的 `other` 条目（§23.8 的第二级来源只认封存描述符，
 * 而这里刻意不封存描述符，否则回放转录会多出一张卡）。
 */
import type { ExtensionDisplay, ExtensionEvent } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

import { WORK_INJECTED_EVENT } from './wire/events.js';

export { WORK_INJECTED_EVENT };

/** 载荷：进入模型的精确正文，以及这段正文里出现的工作项标识（只供观察面计数）。 */
export interface WorkInjectedPayload extends Readonly<Record<string, unknown>> {
  readonly text: string;
  readonly workIds?: readonly string[];
}

export type WorkInjectedEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof WORK_INJECTED_EVENT;
  readonly payload: WorkInjectedPayload;
};

/** 造一条注入事件。投影与载荷出自同一段正文，因此「模型看到的」与「日志里写的」逐字相同。 */
export function workInjectedEvent(payload: WorkInjectedPayload, at?: number): WorkInjectedEvent {
  return {
    type: 'extension',
    extType: WORK_INJECTED_EVENT,
    payload,
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: { kind: 'message', role: 'user', content: [{ kind: 'text', text: payload.text }] },
    },
    uiPresentation: { version: 1, kind: 'none' },
    ...(at === undefined ? {} : { at }),
  };
}

/** 读出一条记录里的注入正文；不是注入事件、或载荷不成形时回 `undefined`。 */
export function workInjectedTextOf(event: { readonly type: string }): string | undefined {
  if (event.type !== 'extension') {
    return undefined;
  }
  const extension = event as ExtensionEvent;
  const text = extension.extType === WORK_INJECTED_EVENT ? extension.payload.text : undefined;
  return typeof text === 'string' ? text : undefined;
}

/** 诊断页与轨迹页共用的那一份描述。标签沿用诊断页现状的「任务清单」。 */
export function workInjectedDisplayOf(payload: WorkInjectedPayload): ExtensionDisplay {
  const firstLine = payload.text.split('\n')[0]?.trim() ?? '';
  const count = payload.workIds?.length ?? 0;
  return {
    title: firstLine === '' ? '任务清单' : firstLine.slice(0, 120),
    tag: '任务清单',
    ...(count === 0 ? {} : { state: `${String(count)} 项` }),
    blocks: [{ kind: 'text', text: payload.text, format: 'plain' }],
  };
}

/** 观察面只搬运事件里已经持久化的字段；`owner` 由运行时按投影注册者填写。 */
export function workInjectedReplayEntry(event: WorkInjectedEvent): ReplayEntryContent {
  return {
    kind: 'presented',
    eventType: 'extension',
    extType: WORK_INJECTED_EVENT,
    owner: '',
    display: workInjectedDisplayOf(event.payload),
  };
}
