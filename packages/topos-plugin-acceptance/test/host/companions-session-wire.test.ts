import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginControlContribution, ToposPluginModule } from '@topos/plugin-node-api';
import companions from '@test-plugin/companions';
import team from '@test-plugin/team';
import work from '@test-plugin/work';
import subagent from '@test-plugin/subagent';
import { createPluginPeerAccess } from '@topos/plugin-runtime';
import { invokePeerControl } from '@/plugin-call-rpc.js';
import { dispatchControl } from '@/control.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { storedSessionPresentation } from '@/session-initialization.js';
import { openWorkspace } from '@host-test/support.js';
import { withLocalHost } from '@host-test/local-host-fixture.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';

function entry(name: string, module: ToposPluginModule) {
  return {
    manifest: parseToposPluginManifest(
      readFileSync(new URL(`../../../topos-plugin-${name}/package.json`, import.meta.url), 'utf8'),
    ),
    activate: module.activate,
  };
}

it('无身份预热后真实 plugin.call 打开默认伙伴的固定对话并保留初始化归属', async () => {
  const fixture = await startRuntimePlugins([
    entry('work', work),
    entry('subagent', subagent),
    entry('team', team),
    entry('companions', companions),
  ]);
  try {
    await withLocalHost(
      async (host) => {
        installPluginCatalog(host, fixture.runtime.catalog, fixture.runtime);
        await openWorkspace(host);
        const record = fixture.runtime.registry
          .list('control')
          .find((one) => one.id === 'companions.sidebar')!;
        const control = record.value as PluginControlContribution;
        const context = {
          ...createPluginPlatformContext(host),
          peers: createPluginPeerAccess({
            registry: fixture.runtime.registry,
            caller: record.plugin,
            invoke: (target, method, params, signal, caller) =>
              invokePeerControl(host, target, method, params, signal, caller),
          }),
        };
        const section = (await control.handle(context, 'companions.sidebar', {})) as {
          items: { key: string; sessionId: string }[];
        };
        const one = section.items[0]!;
        expect(one).toBeDefined();
        const call = () =>
          dispatchControl(host, {
            jsonrpc: '2.0',
            id: 1,
            method: 'plugin.call',
            params: {
              pluginId: '@topos/plugin-companions',
              method: 'companions.ensure-main',
              params: { id: one.key },
            },
          });
        expect(await call()).toMatchObject({ result: { sessionId: one.sessionId } });
        expect(await storedSessionPresentation(host, 'w1', one.sessionId)).toMatchObject({
          owner: '@topos/plugin-companions',
          presentation: { hidden: true, reusable: false },
        });
        expect(host.sessions.get(one.sessionId)).toMatchObject({
          workspaceId: 'w1',
          phase: 'idle',
        });
        expect(await call()).toMatchObject({ result: { sessionId: one.sessionId } });
      },
      { pluginContributions: fixture.runtime.registry },
    );
  } finally {
    await fixture.dispose();
  }
});
