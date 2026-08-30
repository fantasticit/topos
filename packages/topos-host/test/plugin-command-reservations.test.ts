import { describe, expect, it } from 'vitest';
import { registerBuiltinKernelPlugins } from '@/kernel-plugins.js';
import { listPluginCommands } from '@/plugin-command-rpc.js';
import { withHost } from '@/../test/support.js';

describe('插件命令保留名', () => {
  it('服务端按完整目录拒绝冲突，不依赖当前UI搜索词', async () => {
    await withHost(async (host) => {
      await registerBuiltinKernelPlugins(host, [
        {
          manifest: {
            id: '@topos/reservation-fixture',
            version: '1',
            entry: 'index.js',
            registers: {
              tools: [],
              events: [],
              interceptors: [],
              experts: [],
              ui: [],
              prompts: [],
              commands: ['reserved'],
            },
          },
          activate(registry) {
            registry.addControlMethod({
              name: 'reserved',
              catalog: 'reserved-command-names',
              run: () => ['reserved', 'other'],
            });
            registry.addSlashCommand({
              name: 'reserved',
              summary: '保留名冲突',
              action: { kind: 'insert', template: '' },
            });
          },
        },
      ]);
      const result = await listPluginCommands(host);
      expect(result.reservedNames).toEqual(expect.arrayContaining(['reserved', 'other']));
      expect(result.commands.some((command) => command.name === 'reserved')).toBe(false);
      expect(result.rejected.some((command) => command.name === 'reserved')).toBe(true);
    });
  });
});
