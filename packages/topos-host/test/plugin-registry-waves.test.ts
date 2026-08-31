import { describe, expect, it } from 'vitest';
import type { KernelPluginRegistry } from '@topos/core';
import { kernelPluginCapabilitiesOf, registerBuiltinKernelPlugins } from '@/kernel-plugins.js';
import { withHost } from '@/../test/support.js';

describe('宿主统一注册表', () => {
  it('不同发现波次不能绕过能力冲突，原owner保留且冲突者回滚', async () => {
    await withHost(async (host) => {
      const definition = (id: string) => ({
        manifest: {
          id,
          version: '1',
          entry: 'index.js',
          registers: {
            tools: [],
            events: [],
            interceptors: [],
            experts: [],
            ui: [],
            prompts: [],
            commands: [],
          },
        },
        activate(registry: KernelPluginRegistry) {
          registry.addCapability({ id: 'wave-capability', requires: [] });
        },
      });
      await registerBuiltinKernelPlugins(host, [definition('@topos/first-wave')]);
      await registerBuiltinKernelPlugins(host, [definition('@topos/second-wave')]);
      expect(
        kernelPluginCapabilitiesOf(host)
          .filter((owned) => owned.contribution.id === 'wave-capability')
          .map((owned) => owned.pluginId),
      ).toEqual(['@topos/first-wave']);
    });
  });
});
