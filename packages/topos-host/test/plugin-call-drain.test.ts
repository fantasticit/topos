import { describe, expect, it } from 'vitest';

import { controlContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';

import { startRuntimePlugins } from './runtime-plugins.js';
import { withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const OWNER = { id: '@fixture/drain-owner', version: '0.0.1', generation: 1 } as const;
const MANIFEST = syntheticPluginManifest({
  id: OWNER.id,
  key: 'drain-owner',
  controls: ['fixture.hold'],
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function call(id: number) {
  return {
    jsonrpc: '2.0' as const,
    id,
    method: 'plugin.call',
    params: { pluginId: OWNER.id, method: 'fixture.hold', params: {} },
  };
}

function holdingControl() {
  const entered = deferred<AbortSignal>();
  const release = deferred<string>();
  const contribution = controlContribution(['fixture.hold'], (context) => {
    entered.resolve(context.signal ?? new AbortController().signal);
    return release.promise;
  });
  return { contribution, entered, release };
}

describe('plugin.call 在途排空', () => {
  it('排空中止在途 control 并等待它结束；排空后兑现的结果报告为结果未知', async () => {
    const registry = createPluginContributionRegistry();
    const hold = holdingControl();
    registry.register(OWNER, 'control', 'fixture.hold', hold.contribution);

    await withHost(
      async (host) => {
        const reply = dispatchControl(host, call(1));
        const signal = await hold.entered.promise;
        expect(signal.aborted).toBe(false);

        let drained = false;
        const draining = registry.drain(OWNER).then((result) => {
          drained = true;
          return result;
        });
        expect(signal.aborted).toBe(true);
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        expect(drained).toBe(false);

        hold.release.resolve('committed');
        await expect(draining).resolves.toMatchObject({ state: 'disabled' });
        await expect(reply).resolves.toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_OUTCOME_UNKNOWN' } },
        });
        await expect(dispatchControl(host, call(2))).resolves.toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
        });
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('经真实激活控制器停用插件时，等在途 control 结束后才完成停用', async () => {
    const hold = holdingControl();
    const fixture = await startRuntimePlugins([
      {
        manifest: MANIFEST,
        activate(registrar) {
          registrar.register('control', 'fixture.hold', hold.contribution);
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          const reply = dispatchControl(host, call(1));
          const signal = await hold.entered.promise;

          let disabled = false;
          const disabling = dispatchControl(host, {
            jsonrpc: '2.0',
            id: 2,
            method: 'plugin.set-enabled',
            params: { pluginId: OWNER.id, enabled: false },
          }).then((result) => {
            disabled = true;
            return result;
          });
          await waitAborted(signal);
          await new Promise<void>((resolve) => {
            setImmediate(resolve);
          });
          expect(disabled).toBe(false);

          hold.release.resolve('committed');
          await expect(disabling).resolves.toHaveProperty('result');
          await expect(reply).resolves.toMatchObject({
            error: { data: { code: 'PLUGIN_CONTROL_OUTCOME_UNKNOWN' } },
          });
          expect(
            fixture.runtime.catalog.find((entry) => entry.manifest.id === OWNER.id)?.state,
          ).toBe('disabled');
        },
        {
          pluginCatalog: fixture.runtime.catalog,
          pluginContributions: fixture.runtime.registry,
          pluginActivationControl: fixture.runtime,
        },
      );
    } finally {
      await fixture.dispose();
    }
  });
});

/** 中止由停用流程异步触发：以事件为准等待，而不是睡固定时长。 */
function waitAborted(signal: AbortSignal): Promise<void> {
  return signal.aborted
    ? Promise.resolve()
    : new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
}
