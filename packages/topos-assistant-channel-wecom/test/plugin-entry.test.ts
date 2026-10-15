import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('企业微信消息通道提供方入口', () => {
  it('向助理消息通道插槽注册提供方', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['consumed-slot', '@topos/plugin-assistant-channels.connectors'],
    ]);
  });
});
