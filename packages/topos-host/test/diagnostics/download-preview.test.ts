import { expect, it } from 'vitest';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import { prepareDiagnostics } from '@/diagnostics/snapshot.js';
import { dispatchControl } from '@/control.js';
it('诊断下载再次核对摘要、连接和贡献代际，不能绕过预览失效检查', async () => {
  const registry = createPluginContributionRegistry();
  const plugin = { id: 'sample-a', version: '1', generation: 1 };
  registry.register(plugin, 'diagnostic', 'safe', { offline: true, collect: async () => [] });
  await withLocalHost(
    async (host) => {
      const owner = new AbortController();
      const preview = await prepareDiagnostics(
        host,
        { contributionKeys: ['sample-a:safe'], includeRecentErrors: false },
        owner.signal,
      );
      const call = (sha256: string, signal = owner.signal) =>
        dispatchControl(
          host,
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'diagnostics.export-preview',
            params: { snapshotId: preview.snapshotId, sha256 },
          },
          signal,
        );
      expect(await call(preview.sha256)).toMatchObject({
        result: { text: `${JSON.stringify(preview.payload, null, 2)}\n`, sha256: preview.sha256 },
      });
      expect(await call('wrong')).toHaveProperty('error');
      expect(await call(preview.sha256, new AbortController().signal)).toHaveProperty('error');
      await registry.drain(plugin);
      expect(await call(preview.sha256)).toHaveProperty('error');
    },
    { pluginContributions: registry },
  );
});
