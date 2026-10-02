import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { ASSISTANT_CONNECTOR_SLOT } from '@/plugin.js';
import plugin from '@/plugin.js';

describe('助理消息通道插件入口', () => {
  it('注册通道提供方插槽与会话展示投影', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['provided-slot', ASSISTANT_CONNECTOR_SLOT],
      ['session-projection', 'assistant-channels.sessions'],
      ['session-policy', 'assistant-channels.sessions'],
      ['control', 'assistant.local'],
      ['control', 'assistant.open'],
      ['control', 'assistant.list'],
      ['control', 'assistant.remove'],
      ['control', 'assistant.save'],
    ]);
  });
});
