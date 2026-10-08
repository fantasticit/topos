/**
 * 插件事件类型的两半必须对得上：生成与解析在 `@topos/plugin-contract`，前缀常量与形状判据
 * 在 `@topos/core/protocol`（core 不依赖 contract，各持一份字面量）。两份漂移的话，
 * 插件写下的事件在平台眼里就不再是插件事件——没有任何一处会报错。
 */
import { describe, expect, it } from 'vitest';

import { PLUGIN_EVENT_PREFIX, isExtensionEventType, isPluginEventType } from '@topos/core/protocol';
import {
  PLUGIN_EVENT_TYPE_PREFIX,
  parsePluginEventType,
  pluginEventType,
} from '@topos/plugin-contract';

describe('插件事件类型：contract 与 core 一致', () => {
  it('两份前缀同值', () => {
    expect(PLUGIN_EVENT_TYPE_PREFIX).toBe(PLUGIN_EVENT_PREFIX);
  });

  it('contract 生成的每一个类型，core 都认作插件事件与扩展事件，且可反解回原插件', () => {
    for (const pluginId of ['@topos/plugin-external-agent', '@scope/a-b', '@scope/a_b']) {
      const type = pluginEventType(pluginId, 'state-changed');
      expect(isPluginEventType(type)).toBe(true);
      expect(isExtensionEventType(type)).toBe(true);
      expect(parsePluginEventType(type)?.pluginId).toBe(pluginId);
    }
  });
});
