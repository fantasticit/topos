import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { SUBAGENT_REPORT_EVENT, subagentReportReplayEntry } from '@/events.js';
import plugin from '@/plugin.js';
import { SUBAGENT_ASK_PROMPT_FLAG, SUBAGENT_PROMPTS_DIR } from '@/runtime.js';

describe('子代理插件入口', () => {
  it('注册事件、提示词、工具与运行扩展', async () => {
    const registered: string[] = [];
    const contributions = new Map<string, unknown>();
    const registrar = {
      register: vi.fn((kind: string, id: string, contribution: unknown) => {
        registered.push(`${kind}:${id}`);
        contributions.set(`${kind}:${id}`, contribution);
        return { revoke: vi.fn() };
      }),
    } as unknown as PluginRegistrar;

    await plugin.activate(registrar);

    expect(registered.sort()).toEqual([
      'consumed-slot:@topos/plugin-work.executors',
      `event:${SUBAGENT_REPORT_EVENT}`,
      'interceptor:subagent-agent-extension',
      'prompt:subagent',
      'run:subagent-runtime',
      'tool:subagent_experts',
      'tool:subagent_start',
      'tool:subagent_wait',
    ]);
    // 模型投影已内联封存进事件，入口只登记观察面那一条。
    expect(contributions.get(`event:${SUBAGENT_REPORT_EVENT}`)).toEqual({
      replayEntry: subagentReportReplayEntry,
    });
    // 确认闸那个动态标志由本插件自己声明；不声明，`when: subagentAsk` 会让整份提示词装不出来。
    expect(contributions.get('prompt:subagent')).toMatchObject({
      dir: SUBAGENT_PROMPTS_DIR,
      flagNames: [SUBAGENT_ASK_PROMPT_FLAG],
    });
  });
});
