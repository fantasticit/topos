import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  ASSISTANT_CHANNEL_BACKGROUND_SERVICE,
  ASSISTANT_CHANNEL_RUN,
  ASSISTANT_CHANNEL_TOOL,
} from '@/channel-runtime.js';
import { CONNECTOR_CONTROL_METHODS } from '@/connector-control.js';
import { SUMMARY_CONTROL_METHODS } from '@/summary-control.js';
import { CREDENTIAL_CONTROL_METHODS } from '@/credential-control.js';
import { DELIVERY_CONTROL_METHODS } from '@/delivery-control.js';
import { ASSISTANT_CHANNEL_OVERLAY_SURFACE, ASSISTANT_CHANNEL_CONFIG_SURFACE } from '@/browser.js';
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
      ...CONNECTOR_CONTROL_METHODS.map((method) => ['control', method]),
      ...SUMMARY_CONTROL_METHODS.map((method) => ['control', method]),
      ...CREDENTIAL_CONTROL_METHODS.map((method) => ['control', method]),
      ...DELIVERY_CONTROL_METHODS.map((method) => ['control', method]),
      ['background-service', ASSISTANT_CHANNEL_BACKGROUND_SERVICE],
      ['run', ASSISTANT_CHANNEL_RUN],
      ['tool', ASSISTANT_CHANNEL_TOOL],
      ['catalog', 'connectors'],
      ['surface', ASSISTANT_CHANNEL_CONFIG_SURFACE.id],
      ['surface', ASSISTANT_CHANNEL_OVERLAY_SURFACE.id],
    ]);
    const route = register.mock.calls.find(
      (call) => call[0] === 'surface' && call[1] === ASSISTANT_CHANNEL_CONFIG_SURFACE.id,
    )?.[2] as { entry?: string; export?: string } | undefined;
    const overlay = register.mock.calls.find(
      (call) => call[0] === 'surface' && call[1] === ASSISTANT_CHANNEL_OVERLAY_SURFACE.id,
    )?.[2] as { entry?: string; export?: string } | undefined;
    expect(route).toMatchObject({
      entry: 'dist/surface-app/embedded.js',
      export: 'mountAssistantChannelSurface',
    });
    expect(overlay).toMatchObject({
      entry: 'dist/surface-app/embedded.js',
      export: 'mountAssistantChannelOverlay',
    });
  });
});
