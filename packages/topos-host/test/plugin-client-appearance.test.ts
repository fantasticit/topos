import { PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { pluginClientAppearanceExtension } from '@/plugin-client-appearance.js';

import { withHost } from './support.js';

describe('插件客户端外观端口', () => {
  it('经稳定扩展键读写设置并发出变更通知', async () => {
    await withHost(async (host) => {
      const emit = vi.spyOn(host, 'emitDesktop');
      const access = pluginClientAppearanceExtension(host)[PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY];
      access?.write({ scheme: 'dark' });
      expect(access?.read()).toMatchObject({ scheme: 'dark' });
      access?.changed();
      expect(emit).toHaveBeenCalledWith('appearance');
    });
  });
});
