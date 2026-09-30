import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';

describe('记忆插件入口', () => {
  it('显式注册工具、提示词、事件与拦截器', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'memory_write'],
      ['tool', 'memory_search'],
      ['tool', 'memory_update'],
      ['tool', 'memory_remove'],
      ['prompt', 'memory'],
      ['event', 'topos.memory.context'],
      ['interceptor', 'memory-injection'],
      ['interceptor', 'memory-organizer'],
    ]);
  });
});
