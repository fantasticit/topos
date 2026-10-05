import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';
import { CONTEXT_PROMPT_FLAG } from '@/runtime.js';

describe('上下文插件入口', () => {
  it('显式注册工具、提示词、事件与拦截器', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'blob_read'],
      ['prompt', 'context'],
      ['run', 'context-runtime'],
      ['event', 'compaction.summary'],
      ['event', 'compaction.started'],
      ['event', 'compaction.finished'],
      ['interceptor', 'spill'],
      ['interceptor', 'context-compaction'],
      ['interceptor', 'context-pressure'],
      ['control', 'context.usage'],
    ]);
    expect(register.mock.calls.find(([kind]) => kind === 'prompt')?.[2]).toMatchObject({
      flagNames: [CONTEXT_PROMPT_FLAG],
    });
    expect(
      register.mock.calls
        .filter(([kind]) => kind === 'event')
        .map(([, id, contribution]) => [id, typeof contribution.replayEntry]),
    ).toEqual([
      ['compaction.summary', 'function'],
      ['compaction.started', 'function'],
      ['compaction.finished', 'function'],
    ]);
  });
});
