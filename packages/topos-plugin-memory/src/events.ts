/**
 * 记忆注入这一种会话事件的**投影规则**，以及造它的那一个构造器。
 *
 * ## 类型留在 core，规则搬到这里
 *
 * `MemoryInjectedEvent` 仍然是 `@topos/core` 的一支——它**已经冻进 v1、已经写进历史
 * 会话日志**，改名或搬走都是一次线上契约变更（CLI 的脱敏表、桌面端的转录分派、
 * 每一份既有会话的 jsonl 都按 `'memory.injected'` 这个字面量认它）。搬走的是
 * **发它的代码**（`inject.ts`）与**投影它的规则**（本文件）——core 因此不再持有
 * 任何一条"记忆怎么变成模型消息"的知识。
 *
 * ## 投影键
 *
 * `projectionKeyOf` 对非扩展事件取 `type`，所以注册键就是 `'memory.injected'`。
 * 导出成常量是为了让注册点与用例引同一个值：抄错的后果不是报错，而是这种事件
 * 安静地不再进模型历史。
 */
import type { MemoryInjectedEvent } from '@topos/core';
import type { Projection } from '@topos/core/extension';

/** 投影键 = 事件类型名。 */
export const MEMORY_INJECTED_EVENT = 'memory.injected';

/** 造一条记忆注入事件。**唯一的构造入口**，省得别处各拼一遍。 */
export function memoryInjectedEvent(
  payload: Omit<MemoryInjectedEvent, 'type' | 'at'>,
  at?: number,
): MemoryInjectedEvent {
  return {
    type: 'memory.injected',
    scope: payload.scope,
    text: payload.text,
    ...(payload.source === undefined ? {} : { source: payload.source }),
    ...(at === undefined ? {} : { at }),
  };
}

/**
 * 投影规则：**一次搬运，不拼任何东西**（`topos-pluggable-core` D3）。
 *
 * 包裹说明（「你此前记下的事实……」）是 `renderMemoryInjection` 的产物，随记忆本身
 * 一起原样写进了事件；在这里拼上去的话，它就是一段模型看得见却没被记录的内容，
 * 「模型可见即已记录」当场破功——而这种破功不会有任何一处报错。
 *
 * 机检判据是 core 转出的 `fabricatedStrings`：
 * `fabricatedStrings(event, projectMemoryInjected(event))` 必须恒为空表，
 * `test/events.test.ts` 拿它当断言。
 */
export function projectMemoryInjected(event: MemoryInjectedEvent): Projection {
  return { kind: 'message', role: 'user', content: [{ kind: 'text', text: event.text }] };
}
