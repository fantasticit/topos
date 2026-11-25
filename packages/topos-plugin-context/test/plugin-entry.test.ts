import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';
import {
  COMPACTION_FINISHED_EVENT,
  COMPACTION_STARTED_EVENT,
  COMPACTION_SUMMARY_EVENT,
} from '@/events.js';
import plugin from '@/plugin.js';
import { CONTEXT_PROMPT_FLAG } from '@/runtime.js';

describe('上下文插件入口', () => {
  it('显式注册工具、提示词、事件与拦截器', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'blob_read'],
      ['tool', 'context_search'],
      ['prompt', 'context-management'],
      ['run', 'context-runtime'],
      ['event', COMPACTION_SUMMARY_EVENT],
      ['event', COMPACTION_STARTED_EVENT],
      ['event', COMPACTION_FINISHED_EVENT],
      ['interceptor', 'tool-output-spill'],
      ['interceptor', 'context-compaction'],
      ['interceptor', 'context-pressure'],
      ['control', 'context.usage'],
      ['surface', 'context-usage'],
    ]);
    expect(register.mock.calls.find(([kind]) => kind === 'prompt')?.[2]).toMatchObject({
      flagNames: [CONTEXT_PROMPT_FLAG],
    });
    expect(
      register.mock.calls
        .filter(([kind]) => kind === 'event')
        .map(([, id, contribution]) => [
          id,
          typeof contribution.replayEntry,
          // 模型判定内联封存在事件里：不再登记在线投影器。
          typeof contribution.project,
        ]),
    ).toEqual([
      [COMPACTION_SUMMARY_EVENT, 'function', 'undefined'],
      [COMPACTION_STARTED_EVENT, 'function', 'undefined'],
      [COMPACTION_FINISHED_EVENT, 'function', 'undefined'],
    ]);
  });
});
