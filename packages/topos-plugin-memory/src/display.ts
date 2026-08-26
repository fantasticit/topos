/**
 * **注入进上下文的那几条记忆，在转录里长什么样**（`topos-plugin-surface` D1 的 L0）。
 *
 * ## 它补的是什么
 *
 * 每步注入把检索到的记忆写进会话日志，再由 `registerModelVisibleEvent` 投影成一条
 * `role: 'user'` 的消息塞进模型历史。**模型于是读到了几条陈年事实，而屏幕上一个字都
 * 没有**——用户看到的是 agent 忽然提起一件本轮没人说过的事，唯一查得到它的地方是
 * 诊断面里的回放（`session-replay-view.ts`）。
 *
 * 这与「工具返回值没显示出来」不是一回事：那只是少看了点什么，这是**上下文里多了
 * 内容而用户不知道**。「模型可见即已记录」那一半早就有闸守着；这一半一直没有。
 *
 * ## 为什么与 `events.ts` 分开
 *
 * `events.ts` 装的是**会话事件**（`memory.injected`，持久事实，进模型历史，有投影
 * 规则）。这里装的是**agent 事件**（跑完就散的帧，只给人看，不进模型请求、不登记
 * 投影器、不写日志）。两者描述同一件事的两侧，但生命周期与"谁看得见"完全不同——
 * 摆在一个文件里，下一个人迟早会给其中一个加上另一个的性质。
 *
 * **`display` 不进会话日志，这是刻意的。** 「模型可见即已记录」是单向的
 * （模型可见 ⇒ 已记录），对它一无要求；而它描述的那个事实本身另有落点，就是隔壁那条
 * `memory.injected`——重放一条历史会话时，卡片看不见而事实仍在。代价如实说：
 * **重放看不见这些卡**，与 `work.delta` / `subagent.*` 今天的处境逐字相同。
 */
import { extensionDisplayEvent, type ExtensionDisplay } from '@topos/core/extension';
import type { AgentEvent } from '@topos/core';

import { MEMORY_NAMESPACE } from './types.js';
import type { MemoryRecord, MemoryScope } from './types.js';
import type { MemoryContextPayload } from './events.js';

/** 事件名。线上类型是 `<MEMORY_NAMESPACE>.<它>`。 */
export const MEMORY_INJECTED_DISPLAY_EVENT = 'injected';
export const MEMORY_CONTEXT_DISPLAY_EVENT = 'context';

/**
 * 那条卡在线上的事件类型。
 *
 * **算出来而不是抄一个字面量**：`extensionEventType` 那道撞名闸（插件名 + 事件名恰好
 * 拼成核心事件类型时抛）只有真的经过它才生效。
 */
export const MEMORY_INJECTED_DISPLAY_TYPE = displayTypeOf();
export const MEMORY_CONTEXT_DISPLAY_TYPE = contextDisplayTypeOf();

function displayTypeOf(): string {
  const probe = extensionDisplayEvent({
    pluginId: MEMORY_NAMESPACE,
    name: MEMORY_INJECTED_DISPLAY_EVENT,
    display: { title: '' },
  });
  return probe.unknownType;
}

function contextDisplayTypeOf(): string {
  return extensionDisplayEvent({
    pluginId: MEMORY_NAMESPACE,
    name: MEMORY_CONTEXT_DISPLAY_EVENT,
    display: { title: '' },
  }).unknownType;
}

/**
 * 卡上给每个作用域的短标签。
 *
 * **与 `inject.ts` 那份 `SCOPE_LABEL` 刻意不同**：那一份是写给**模型**看的整句话
 * （「用户级 · 跨工作区长期有效」），因为它要在模型面前解释这几条记忆的时效性。
 * 这一份是**条目上那枚小标签**，有 120 字上限而且要一眼扫得过去。两份各有读者，
 * 合成一份的话，要么卡上挤着一句解释，要么模型少了那句它真的需要的说明。
 */
const SCOPE_TAG: Readonly<Record<MemoryScope, string>> = {
  user: '用户级',
  workspace: '工作区级',
  session: '会话级',
  run: '运行级',
};

const CONTEXT_SOURCE_LABEL = {
  model: '模型写入',
  user: '用户维护',
  organizer: '候选审核通过',
} as const;

/** 卡上那份呈现描述。抽出来是为了让用例断言得到它，而不必先跑一次拦截器。 */
export function memoryInjectionDisplayOf(records: readonly MemoryRecord[]): ExtensionDisplay {
  return {
    title: `注入了 ${String(records.length)} 条记忆`,
    /*
     * 图标与色调**照抄记忆三件工具的身份**（`agent-identity.ts` 里 `memory_write` /
     * `memory_search` 都是 `teal` + `database`）。同一块能力在同一屏上出现两次却是
     * 两个颜色，色调就从索引变成了噪音。
     */
    icon: 'database',
    tone: 'teal',
    tag: '记忆',
    summary: '这一步模型多读到了下面这些；它们检索自记忆，不是本轮说过的话。',
    blocks: [
      {
        kind: 'items',
        /*
         * **一条记忆一个条目，正文原样。** 只给条数的话，用户仍然答不出"它到底
         * 读到了什么"——而那正是这张卡存在的全部理由。超长由渲染端截断
         * （120 字上限），本端不截：截了就有两处答案。
         */
        items: records.map((record) => ({
          label: record.text,
          tag: SCOPE_TAG[record.scope],
          // 谁写的：模型自己记的与用户手写的，纠错路径不一样（用户写的删不掉）。
          ...(record.source === undefined ? {} : { state: labelOfSource(record.source) }),
        })),
      },
    ],
  };
}

function labelOfSource(source: 'model' | 'user'): string {
  return source === 'user' ? '用户写的' : '模型记的';
}

/**
 * 造那条事件。
 *
 * `message` 是**读不出呈现描述时的那一行**：命令行今天对扩展事件是静默丢弃的，
 * 而更老的界面根本没有 `PresentationCard`。给了它，降级是一行说得出话的提示。
 */
export function memoryInjectionDisplayEvent(records: readonly MemoryRecord[]): AgentEvent {
  return extensionDisplayEvent({
    pluginId: MEMORY_NAMESPACE,
    name: MEMORY_INJECTED_DISPLAY_EVENT,
    display: memoryInjectionDisplayOf(records),
    message: `往上下文里注入了 ${String(records.length)} 条记忆。`,
  });
}

/** V2 快照卡：展示本轮选择证据、降级与预算裁切，正文取事件里已记录的精确文本。 */
export function memoryContextDisplayEvent(payload: MemoryContextPayload): AgentEvent {
  const degraded = payload.fallback.length > 0;
  let state = '完整';
  if (payload.budget.truncated) {
    state = '已按预算截断';
  } else if (degraded) {
    state = '已降级';
  }
  return extensionDisplayEvent({
    pluginId: MEMORY_NAMESPACE,
    name: MEMORY_CONTEXT_DISPLAY_EVENT,
    display: {
      title: `本轮召回 ${payload.records.length} 条记忆`,
      icon: 'database',
      tone: degraded ? 'amber' : 'teal',
      tag: '记忆',
      summary: `使用 ${payload.budget.usedTokens}/${payload.budget.limitTokens} 个估算 token。`,
      state,
      blocks: [
        { kind: 'text', text: payload.text, format: 'plain' },
        {
          kind: 'items',
          items: payload.records.map((record) => ({
            label: `${record.id}@${record.revision}`,
            tag: SCOPE_TAG[record.scope],
            state: `${CONTEXT_SOURCE_LABEL[record.source]} · ${record.reasons.join('、')}`,
          })),
        },
        ...(payload.fallback.length === 0
          ? []
          : [{ kind: 'chips' as const, chips: payload.fallback }]),
      ],
    },
    message: `本轮召回了 ${payload.records.length} 条记忆。`,
  });
}
