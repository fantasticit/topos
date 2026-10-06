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
      ['event', 'memory.injected'],
      ['interceptor', 'memory-injection'],
      ['interceptor', 'memory-organizer'],
      ['run', 'memory-model-context'],
      ['background-service', 'memory-proposal-owner'],
      ['consumed-slot', '@topos/plugin-work.executors'],
      ['control', 'memory.list'],
      ['control', 'memory.create'],
      ['control', 'memory.update'],
      ['control', 'memory.remove'],
      ['control', 'memory.history'],
      ['control', 'memory.search'],
      ['control', 'memory.proposals.list'],
      ['control', 'memory.proposals.accept'],
      ['control', 'memory.proposals.reject'],
      ['control', 'memory.settings.get'],
      ['control', 'memory.settings.update'],
    ]);
    const context = register.mock.calls.find(
      (call) => call[0] === 'event' && call[1] === 'topos.memory.context',
    )?.[2] as {
      replayEntry(value: unknown): unknown;
    };
    expect(
      context.replayEntry({
        payload: { records: [{ text: '只暴露正文' }], fallback: [] },
      }),
    ).toEqual({
      kind: 'other',
      eventType: 'extension',
      extType: 'topos.memory.context',
      extensionPayload: { records: [{ text: '只暴露正文' }], degraded: false },
    });
    const legacy = register.mock.calls.find(
      (call) => call[0] === 'event' && call[1] === 'memory.injected',
    )?.[2] as {
      replayEntry(value: unknown): unknown;
    };
    expect(legacy.replayEntry({ scope: 'workspace', text: '旧记忆', source: 'MEMORY.md' })).toEqual(
      { kind: 'memory', scope: 'workspace', text: '旧记忆', source: 'MEMORY.md' },
    );
  });
});
