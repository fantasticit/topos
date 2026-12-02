import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';

describe('记忆插件入口', () => {
  it('显式注册工具、提示词、事件与拦截器', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['control', 'memory.instances.bind'],
      ['control', 'memory.instances.bound'],
      ['control', 'memory.instances.list'],
      ['control', 'memory.instances.create'],
      ['control', 'memory.instances.update'],
      ['control', 'memory.instances.remove'],
      ['control', 'memory.instances.background.get'],
      ['control', 'memory.instances.background.update'],
      ['tool', 'memory_write'],
      ['tool', 'memory_search'],
      ['tool', 'memory_update'],
      ['tool', 'memory_remove'],
      ['prompt', 'memory'],
      ['event', 'plugin.p_QHRvcG9zL3BsdWdpbi1tZW1vcnk.context'],
      ['interceptor', 'memory-injection'],
      ['interceptor', 'memory-organizer'],
      ['run', 'memory-model-context'],
      ['session-context', 'memory-recall'],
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
      ['surface', 'memory-settings'],
    ]);
    expect(
      register.mock.calls.find(([kind, id]) => kind === 'surface' && id === 'memory-settings')?.[2],
    ).toEqual(
      expect.objectContaining({
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    const context = register.mock.calls.find(
      (call) => call[0] === 'event' && call[1] === 'plugin.p_QHRvcG9zL3BsdWdpbi1tZW1vcnk.context',
    )?.[2] as {
      replayEntry(value: unknown): unknown;
    };
    expect(
      context.replayEntry({
        payload: { records: [{ text: '只暴露正文' }], fallback: [] },
      }),
    ).toEqual({
      kind: 'presented',
      eventType: 'extension',
      extType: 'plugin.p_QHRvcG9zL3BsdWdpbi1tZW1vcnk.context',
      owner: 'topos.memory',
      display: {
        tag: '参考记忆',
        title: '本轮参考了 1 条记忆',
        blocks: [{ kind: 'text', text: '只暴露正文', format: 'prose' }],
      },
    });
  });
});
