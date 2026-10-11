/**
 * 扩展事件的协议信封（`topos-pluggable-core` D4）。
 *
 * `codec.ts` 的 `$unknown` 逃生舱**今天就能原样搬运**不认识的事件，但它零调用者、
 * 零背书——没人说过"扩展事件走这条路"，也没人说过线上类型该长什么样。本文件把它
 * 正式化，并把**代价一并钉住**：
 *
 * > core 不解释扩展事件 = core 也**无法机检**它的「模型可见即已记录」。
 *
 * 协议**不抬次版本**：`$unknown` 是既有机制，不是新增的事件类型。
 */
import { describe, expect, it } from 'vitest';

import { decodeFrame, encodeFrame } from '@/protocol/codec';
import {
  AGENT_EVENT_TYPES,
  extensionEventType,
  isAgentEventType,
  isExtensionEventType,
  isUnknownAgentEvent,
} from '@/protocol/events';
import { PROTOCOL_MINOR_VERSION, PROTOCOL_VERSION } from '@/protocol/version';

const WIRE = JSON.stringify({
  v: PROTOCOL_VERSION,
  vMinor: PROTOCOL_MINOR_VERSION,
  runId: 'r1',
  seq: 7,
  ts: 1700000000000,
  kind: 'event',
  event: { type: 'topos-memory.recalled', entries: 3, note: '扩展自己的字段' },
});

describe('扩展事件的线上类型', () => {
  it('形如 `<pluginId>.<name>`，且**撞上核心事件类型就当场拒绝**', () => {
    expect(extensionEventType('topos-memory', 'recalled')).toBe('topos-memory.recalled');
    // 一个叫 `run` 的插件注册 `started`，线上就是 `run.started`——那会被 core 解释成
    // 自己的事件。这不是理论风险：核心事件类型本身就是 `<域>.<名>` 的形状。
    expect(() => extensionEventType('run', 'started')).toThrow(/run\.started/);
  });

  it('`isExtensionEventType` 与 `isAgentEventType` 恰好互斥，一个类型不会两边都算', () => {
    const core = AGENT_EVENT_TYPES.filter((type) => isExtensionEventType(type));
    const ext = 'topos-memory.recalled';

    expect(core).toEqual([]);
    expect(isExtensionEventType(ext)).toBe(true);
    expect(isAgentEventType(ext)).toBe(false);
    // 没有命名空间的名字不是扩展事件——`notice` / `error` 这种裸名是核心保留的形状。
    expect(isExtensionEventType('recalled')).toBe(false);
  });

  /**
   * 插件经 U1 原语（`extensionDisplayEvent` / 插件事件前缀）造事件；裸拼接出口只剩 core
   * 内部那一个调用者（`extensionDisplayEvent` 的撞名闸），不再经插件入口转出。
   */
  it('插件入口 `@topos/core/extension` 不再转出拼接出口 `extensionEventType`', async () => {
    const entry = (await import('@/extension/index')) as Record<string, unknown>;

    expect(entry.extensionEventType).toBeUndefined();
    expect(typeof entry.extensionDisplayEvent).toBe('function');
  });
});

describe('中转：解码再编码，一个字节都不许磨掉', () => {
  it('core 不认识的扩展事件被收进 `$unknown`，载荷原样保留', () => {
    const decoded = decodeFrame(WIRE);
    if (!decoded.ok || decoded.frame.kind !== 'event') {
      throw new Error('这一帧应当解得出来');
    }

    expect(isUnknownAgentEvent(decoded.frame.event)).toBe(true);
    expect(isUnknownAgentEvent(decoded.frame.event) ? decoded.frame.event.unknownType : '').toBe(
      'topos-memory.recalled',
    );
  });

  it('转发一次之后线上帧与收到时逐字相同', () => {
    const decoded = decodeFrame(WIRE);

    expect(decoded.ok ? encodeFrame(decoded.frame) : '<解不出来>').toBe(WIRE);
  });
});
