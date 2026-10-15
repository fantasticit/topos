import { expect, it } from 'vitest';

import type {
  ModelStreamChunk,
  ModelTransport,
  RunContext,
  TransportContext,
  TransportRequest,
} from '@topos/core';
import type { PluginScopeContext } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { USER_STOP_REASON } from '@/session-table.js';

import { openWorkspace, provisionModel, withHost } from '@/../test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@/../test/synthetic-plugin.js';

const manifest = syntheticPluginManifest({
  id: '@fixture/lifecycle-interrupt-wire',
  key: 'lifecycle-interrupt-wire',
  lifecycles: [{ id: 'session-run' }],
});
const catalog = syntheticPluginCatalog([manifest]);
const plugin = { id: manifest.id, version: manifest.version, generation: 1 };

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function hangingTransport(reached: () => void): ModelTransport {
  return {
    id: 'lifecycle-interrupt-wire',
    async *stream(
      _request: TransportRequest,
      context: TransportContext,
    ): AsyncIterable<ModelStreamChunk> {
      const signal = context.signal;
      if (signal === undefined) {
        throw new Error('模型请求缺少运行中止信号');
      }
      yield { type: 'message_start', messageId: 'wire-run' };
      reached();
      await new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      throw signal.reason;
    },
  };
}

it('Host 把运行中止与会话归档接到通用插件生命周期', async () => {
  const registry = createPluginContributionRegistry();
  const runOpened = deferred();
  const modelReached = deferred();
  const runClosed = deferred();
  let runSignal: AbortSignal | undefined;
  let sessionCloseCount = 0;
  registry.register(plugin, 'lifecycle', 'session-run', {
    openSession: () => ({
      close() {
        sessionCloseCount += 1;
      },
    }),
    openRun(context: PluginScopeContext<'run'>) {
      const port = context.platform.capability<{ current(): RunContext }>('run.context');
      if (port === undefined) {
        throw new Error('Host 没有向插件运行层提供 run.context');
      }
      runSignal = port.current().signal;
      runOpened.resolve();
      return { close: runClosed.resolve };
    },
  });

  await withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('session', 'w1');

      await host.submit('session', '执行任务', 'workspace-write');
      await Promise.all([runOpened.promise, modelReached.promise]);
      host.interruptSession('session');

      expect(runSignal?.aborted).toBe(true);
      expect(runSignal?.reason).toBe(USER_STOP_REASON);
      await runClosed.promise;

      await host.archiveSession('session');
      expect(sessionCloseCount).toBe(1);
    },
    {
      pluginCatalog: catalog,
      pluginContributions: registry,
      transport: hangingTransport(modelReached.resolve),
    },
  );
});
