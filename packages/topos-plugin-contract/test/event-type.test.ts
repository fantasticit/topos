/**
 * 插件事件类型的唯一生成与解析出口：`plugin.<pluginKeyOf(pluginId)>.<local>`。
 *
 * 两条性质缺一不可：
 *
 *  - **可逆**：从线上类型能还原出写下它的插件 id，平台据此裁 owner；
 *  - **无碰撞**：不同的 `(pluginId, local)` 永远不会生成同一个类型。下划线化
 *    （`@topos/plugin-external-agent` → `topos_plugin_external_agent`）两条都不满足：
 *    `a-b` 与 `a_b` 撞成同一个键，也就没法唯一地反解。
 */
import { describe, expect, it } from 'vitest';

import {
  PLUGIN_EVENT_TYPE_PREFIX,
  parsePluginEventType,
  pluginEventType,
  pluginKeyOf,
} from '@/index.js';

const IDS = [
  '@topos/plugin-external-agent',
  '@scope/a-b',
  '@scope/a_b',
  'plain',
  'a',
  '@作者/插件',
] as const;

describe('pluginEventType', () => {
  it('按 plugin.<pluginKey>.<local> 拼出线上类型', () => {
    expect(pluginEventType('@scope/a-b', 'started')).toBe(
      `plugin.${pluginKeyOf('@scope/a-b')}.started`,
    );
    expect(PLUGIN_EVENT_TYPE_PREFIX).toBe('plugin.');
  });

  it('不是下划线化的写法：那种写法不可逆且会碰撞', () => {
    expect(pluginEventType('@topos/plugin-external-agent', 'turn')).not.toBe(
      'plugin.topos_plugin_external_agent.turn',
    );
    expect(pluginEventType('@scope/a-b', 'x')).not.toBe(pluginEventType('@scope/a_b', 'x'));
  });

  it('不同的 (pluginId, local) 生成的类型两两不同', () => {
    const seen = new Set<string>();
    for (const id of IDS) {
      for (const local of ['x', 'x-y', 'xy', 'y']) {
        seen.add(pluginEventType(id, local));
      }
    }
    expect(seen.size).toBe(IDS.length * 4);
  });

  it.each(['', 'A', 'a.b', 'a_b', 'a b', 'x'.repeat(49)])('拒绝非法的 local 段 %j', (local) => {
    expect(() => pluginEventType('@scope/a-b', local)).toThrow(TypeError);
  });

  it('local 段长度上界是 48', () => {
    expect(() => pluginEventType('@scope/a-b', 'x'.repeat(48))).not.toThrow();
  });

  it('拒绝空插件 id', () => {
    expect(() => pluginEventType(' ', 'x')).toThrow(TypeError);
  });
});

describe('parsePluginEventType', () => {
  it('与生成互逆：还原出插件 id、插件键与 local 段', () => {
    for (const id of IDS) {
      const type = pluginEventType(id, 'state-changed');
      expect(parsePluginEventType(type)).toEqual({
        pluginId: id,
        pluginKey: pluginKeyOf(id),
        local: 'state-changed',
      });
    }
  });

  it.each([
    ['没有前缀', `${pluginKeyOf('a')}.x`],
    ['别的前缀', `plugins.${pluginKeyOf('a')}.x`],
    ['少一段', `plugin.${pluginKeyOf('a')}`],
    ['多一段', `plugin.${pluginKeyOf('a')}.x.y`],
    ['键缺 p_ 前缀', 'plugin.YQ.x'],
    ['键不是 base64url', 'plugin.p_Y$.x'],
    // 'a' 的规范编码是 p_YQ；p_YR 解码出来同样是 'a'，但不是规范形——接受它就有两个
    // 线上类型指向同一个 owner，可逆性就破了。
    ['键不是规范编码', 'plugin.p_YR.x'],
    ['下划线化的旧写法', 'plugin.topos_plugin_external_agent.turn'],
    ['local 段非法', `plugin.${pluginKeyOf('a')}.X`],
    ['local 段为空', `plugin.${pluginKeyOf('a')}.`],
    ['核心事件类型', 'run.started'],
  ])('%s → undefined', (_label, type) => {
    expect(parsePluginEventType(type)).toBeUndefined();
  });
});
