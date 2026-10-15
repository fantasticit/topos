/**
 * **plugin.call 的调用方中止信号**：客户端断开（控制面 WebSocket 关闭）后，在途 control 拿到的
 * `context.signal` 必须随之中止——插件据此停下有界等待（如外部任务审阅的收尾等待），
 * 而不是在没人收结果的连接上空等满上限。排空中止（`plugin-call-drain.test.ts`）照旧有效。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { controlContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const OWNER = { id: '@fixture/request-abort', version: '0.0.1', generation: 1 } as const;
const MANIFEST = syntheticPluginManifest({
  id: OWNER.id,
  key: 'request-abort',
  controls: ['fixture.hold'],
});

const listeners: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const item of listeners.splice(0)) {
    await item.close();
  }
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

function holdingRegistry() {
  const entered = deferred<AbortSignal>();
  const release = deferred<string>();
  const registry = createPluginContributionRegistry();
  registry.register(
    OWNER,
    'control',
    'fixture.hold',
    controlContribution(['fixture.hold'], (context) => {
      entered.resolve(context.signal ?? new AbortController().signal);
      return release.promise;
    }),
  );
  return { registry, entered, release };
}

/** 中止由连接关闭异步触发：以事件为准等待，而不是睡固定时长。 */
function waitAborted(signal: AbortSignal): Promise<void> {
  return signal.aborted
    ? Promise.resolve()
    : new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
}

describe('plugin.call 的调用方中止', () => {
  it('dispatchControl 收到的请求信号中止时，在途 control 的上下文信号随之中止', async () => {
    const { registry, entered, release } = holdingRegistry();

    await withHost(
      async (host) => {
        const request = new AbortController();
        const reply = dispatchControl(host, call(1), request.signal);
        const signal = await entered.promise;
        expect(signal.aborted).toBe(false);

        const reason = new Error('fixture-disconnect');
        request.abort(reason);
        expect(signal.aborted).toBe(true);
        expect(signal.reason).toBe(reason);

        release.resolve('done');
        await reply;
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('控制面 WebSocket 断开后，在途 control 的上下文信号中止', async () => {
    const { registry, entered, release } = holdingRegistry();

    await withHost(
      async (host) => {
        const token = mintToken();
        const listening = await startListening({ host, token });
        listeners.push(listening);
        const ws = new WebSocket(`${listening.controlUrl}?token=${token}`);
        await new Promise<void>((resolve, reject) => {
          ws.addEventListener('open', () => resolve(), { once: true });
          ws.addEventListener('error', () => reject(new Error('ws error')), { once: true });
        });
        ws.send(JSON.stringify(call(1)));
        const signal = await entered.promise;
        expect(signal.aborted).toBe(false);

        ws.close();
        await waitAborted(signal);
        expect(signal.aborted).toBe(true);
        release.resolve('done');
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });
});
