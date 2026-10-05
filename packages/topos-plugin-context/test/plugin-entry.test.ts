import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';

describe('上下文插件入口', () => {
  it('显式注册工具、提示词、事件与拦截器', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'blob_read'],
      ['prompt', 'context'],
      ['event', 'compaction.summary'],
      ['interceptor', 'spill'],
      ['interceptor', 'context-compaction'],
      ['interceptor', 'context-pressure'],
      ['control', 'context.usage'],
    ]);
  });
});
