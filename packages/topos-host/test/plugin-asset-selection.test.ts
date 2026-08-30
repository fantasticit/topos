import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeSessionAssetSelection } from '@topos/core';
import { hostAssetSelection } from '@/plugin-asset-selection.js';
import { registerBuiltinKernelPlugins } from '@/kernel-plugins.js';
import { openWorkspace, withHost } from '@/../test/support.js';

describe('插件资产选择解析', () => {
  it('仅缺失格式交给resolver；显式none与损坏记录不触发fallback，多提供方拒绝', async () => {
    await withHost(async (host) => {
      let calls = 0;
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
        activate(registry: import('@topos/core').KernelPluginRegistry) {
          registry.addCapability({
            id: id.split('/').at(-1)!,
            requires: [],
            assetKinds: ['fixture-kind'],
          });
          registry.addControlMethod({
            name: 'selection',
            catalog: 'asset-selection',
            run: () => {
              calls++;
              return { kind: 'fixture-kind', id: 'chosen', provider: id };
            },
          });
        },
      });
      await registerBuiltinKernelPlugins(host, [definition('@topos/fixture-selection')]);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      expect(await hostAssetSelection(host, workspace, 's')).toMatchObject({
        kind: 'fixture-kind',
        id: 'chosen',
      });
      expect(calls).toBe(1);
      await writeSessionAssetSelection(workspace, 's', undefined);
      expect(await hostAssetSelection(host, workspace, 's')).toBeUndefined();
      expect(calls).toBe(1);
      await host.process.docs.write(
        path.join(workspace.scope.paths.sessions, 's', 'team.json'),
        '{',
      );
      await expect(hostAssetSelection(host, workspace, 's')).rejects.toMatchObject({
        code: 'INVALID_ASSET_SELECTION',
      });
      expect(calls).toBe(1);
      await registerBuiltinKernelPlugins(host, [definition('@topos/fixture-second')]);
      await expect(hostAssetSelection(host, workspace, 'fresh')).rejects.toMatchObject({
        code: 'ASSET_SELECTION_CONFLICT',
      });
    });
  });
});
