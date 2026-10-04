import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('子代理插件入口', () => {
  it('注册事件、提示词、工具与运行扩展', async () => {
    const registered: string[] = [];
    const registrar = {
      register: vi.fn((kind: string, id: string) => {
        registered.push(`${kind}:${id}`);
        return { revoke: vi.fn() };
      }),
    } as unknown as PluginRegistrar;

    await plugin.activate(registrar);

    expect(registered.sort()).toEqual([
      'consumed-slot:@topos/plugin-work.executors',
      'event:subagent.report',
      'interceptor:subagent-agent-extension',
      'prompt:subagent',
      'run:subagent-runtime',
      'tool:subagent_experts',
      'tool:subagent_start',
      'tool:subagent_wait',
    ]);
  });
});
