/**
 * core 对插件事件类型只认**形状**：`plugin.` 前缀 + 两个不含点号的非空段。
 *
 * 插件键的编码与反解属于 `@topos/plugin-contract`（core 不依赖它）；core 这一侧只需要
 * 回答"这是不是插件命名空间里的事件"，好让平台代码不必去认任何一个具体插件。
 */
import { describe, expect, it } from 'vitest';

import { PLUGIN_EVENT_PREFIX, isExtensionEventType, isPluginEventType } from '@/protocol/index';

describe('isPluginEventType', () => {
  it('前缀是 plugin.', () => {
    expect(PLUGIN_EVENT_PREFIX).toBe('plugin.');
  });

  it('认得 plugin.<键>.<本地名>，且它同时是一个合法的扩展事件类型', () => {
    const type = 'plugin.p_QHNjb3BlL2EtYg.state-changed';
    expect(isPluginEventType(type)).toBe(true);
    expect(isExtensionEventType(type)).toBe(true);
  });

  it.each([
    'run.started',
    'plugin.',
    'plugin.p_x',
    'plugin.p_x.',
    'plugin..x',
    'plugin.p_x.y.z',
    'plugins.p_x.y',
    'topos.memory.context',
  ])('%j 不是插件事件类型', (type) => {
    expect(isPluginEventType(type)).toBe(false);
  });
});
