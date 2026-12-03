import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import type { ToposHost } from '@/host.js';
import { withLocalHost } from '@host-test/local-host-fixture.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';
import {
  DESKTOP_PROFILE,
  OFFICIAL_PLUGIN_CATALOG,
} from '@acceptance-test/fixtures/official-plugin-catalog.js';
import theme from '@topos/plugin-app-theme/plugin';
import channels from '@test-plugin/assistant-channels';
import automation from '@test-plugin/automation';
import calendar from '@test-plugin/calendar';
import companions from '@test-plugin/companions';
import documentRender from '@test-plugin/document-render';
import localEngines from '@test-plugin/local-engines';
import memory from '@test-plugin/memory';
import team from '@test-plugin/team';
import work from '@test-plugin/work';

const services = {
  '@topos/plugin-app-theme': theme,
  '@topos/plugin-assistant-channels': channels,
  '@topos/plugin-automation': automation,
  '@topos/plugin-calendar': calendar,
  '@topos/plugin-companions': companions,
  '@topos/plugin-document-render': documentRender,
  '@topos/plugin-local-engines': localEngines,
  '@topos/plugin-memory': memory,
  '@topos/plugin-team': team,
};

const fixtures = Object.entries({ ...services, '@topos/plugin-work': work }).map(([id, module]) => {
  const { trusted, removable, nativeCapabilities, nativeCapabilityPolicies } =
    DESKTOP_PROFILE!.plugins.find((item) => item.package === id)!;
  return {
    manifest: OFFICIAL_PLUGIN_CATALOG.find(({ manifest }) => manifest.id === id)!.manifest,
    policy: { trusted, removable, nativeCapabilities, nativeCapabilityPolicies },
    activate: module.activate,
  };
});

function control(host: ToposHost, signal?: AbortSignal) {
  return (method: string, params = {}) =>
    dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params }, signal);
}

async function withServices(pluginIds: readonly string[], run: (host: ToposHost) => Promise<void>) {
  const plugins = await startRuntimePlugins(fixtures);
  try {
    await withLocalHost(
      async (host) => {
        installPluginCatalog(host, plugins.runtime.catalog, plugins.runtime);
        expect(
          plugins.runtime.registry.list('background-service').map(({ plugin }) => plugin.id),
        ).toEqual(expect.arrayContaining([...pluginIds]));
        const enabled = new Set(pluginIds);
        await host.setPluginBackgroundServicesEnabled(enabled);
        host.startPluginBackgroundServices();
        await host.setPluginBackgroundServicesEnabled(enabled);
        await run(host);
      },
      { pluginContributions: plugins.runtime.registry },
    );
  } finally {
    await plugins.dispose();
  }
}

it.each(Object.keys(services))('内置服务 %s 空闲时允许退出交接', async (id) => {
  await withServices([id], async (host) => {
    const owner = new AbortController();
    const rpc = control(host, owner.signal);
    try {
      await expect
        .poll(() => rpc('desktop.lifecycle.inspect'))
        .toMatchObject({
          result: { ready: true, blockers: [] },
        });
      const prepared = await rpc('desktop.lifecycle.prepare', { kind: 'quit' });
      expect(prepared).toMatchObject({ result: { token: expect.any(String) } });
      const { token } = (prepared as { result: { token: string } }).result;
      expect(await rpc('desktop.lifecycle.handoff', { token })).toMatchObject({
        result: { authorized: true, kind: 'quit' },
      });
    } finally {
      owner.abort();
    }
  });
});

it('全部内置服务空闲时允许检查，运行与未保存内容仍然阻止退出', async () => {
  await withServices(Object.keys(services), async (host) => {
    const rpc = control(host);
    await expect
      .poll(() => rpc('desktop.lifecycle.inspect'))
      .toMatchObject({
        result: { ready: true, blockers: [] },
      });
    const lease = host.runBudget.reserve()!;
    expect(host.runBudget.acquire(lease)).toBe(true);
    const prepare = () => rpc('desktop.lifecycle.prepare', { kind: 'quit', discardDrafts: true });
    const blocked = { error: { data: { code: 'LIFECYCLE_BLOCKED' } } };
    try {
      expect(await prepare()).toMatchObject(blocked);
      expect(await rpc('desktop.lifecycle.inspect')).toMatchObject({
        result: { blockers: expect.arrayContaining(['running']) },
      });
    } finally {
      host.runBudget.release(lease);
    }
    const window = await rpc('desktop.windows.register', { kind: 'main' });
    const { windowId } = (window as { result: { windowId: string } }).result;
    await rpc('desktop.windows.checkpoint', {
      windowId,
      revision: 1,
      dirty: true,
      composing: false,
      pendingWrites: 1,
    });
    expect(await prepare()).toMatchObject(blocked);
    await rpc('desktop.windows.checkpoint', {
      windowId,
      revision: 2,
      dirty: true,
      composing: false,
      pendingWrites: 0,
    });
    expect(await rpc('desktop.lifecycle.prepare', { kind: 'quit' })).toMatchObject(blocked);
    expect(await rpc('desktop.lifecycle.inspect')).toMatchObject({
      result: {
        windows: [
          expect.objectContaining({ checkpoint: expect.objectContaining({ dirty: true }) }),
        ],
      },
    });

    const saved = { windowId, revision: 3, dirty: false, composing: false, pendingWrites: 0 };
    await rpc('desktop.windows.checkpoint', saved);
    const owner = new AbortController();
    const exit = control(host, owner.signal);
    const checking = exit('desktop.lifecycle.prepare', { kind: 'quit' });
    try {
      await expect
        .poll(() => rpc('desktop.lifecycle.inspect'))
        .toMatchObject({
          result: { barrierId: expect.any(String) },
        });
      const snapshot = await rpc('desktop.lifecycle.inspect');
      const { barrierId } = (snapshot as { result: { barrierId: string } }).result;
      await rpc('desktop.windows.checkpoint', { ...saved, barrierId });
      const prepared = await checking;
      expect(prepared).toMatchObject({ result: { token: expect.any(String) } });
      const { token } = (prepared as { result: { token: string } }).result;
      expect(await exit('desktop.lifecycle.handoff', { token })).toMatchObject({
        result: { authorized: true, kind: 'quit' },
      });
    } finally {
      owner.abort();
      await checking;
    }
  });
});
