import { expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, RunContext, TransportRequest } from '@topos/core';
import type { PluginRunAttachmentContext } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { openWorkspace, provisionModel, withHost } from '@/../test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@/../test/synthetic-plugin.js';

const manifest = syntheticPluginManifest({
  id: '@fixture/run-cleanup',
  key: 'run-cleanup',
  lifecycles: [{ id: 'cleanup-wire' }],
});
const catalog = syntheticPluginCatalog([manifest]);
const plugin = { id: manifest.id, version: manifest.version, generation: 1 };

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 5_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

function gatedTransport(): ModelTransport & {
  readonly requests: TransportRequest[];
  release(): void;
} {
  const requests: TransportRequest[] = [];
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    id: 'cleanup-wire',
    requests,
    release,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      if (requests.length === 1) {
        await gate;
      }
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function leafErrors(error: unknown): readonly unknown[] {
  return error instanceof AggregateError ? error.errors.flatMap(leafErrors) : [error];
}

it('附件装配与数据作用域关闭同时失败时保留首因并释放本轮资源', async () => {
  const registry = createPluginContributionRegistry();
  const attachFailure = new Error('ATTACH_FAILED');
  const dataCloseFailure = new Error('DATA_RUN_CLOSE_FAILED');
  let dataClosed = 0;
  registry.register(plugin, 'lifecycle', 'cleanup-wire', {
    openRun: () => ({
      close() {
        dataClosed += 1;
        throw dataCloseFailure;
      },
    }),
  });
  registry.register(plugin, 'run', 'cleanup-wire', {
    materialize: async () => ({}),
    attach: async () => {
      throw attachFailure;
    },
  });

  await withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('cleanup-wire', 'w1');

      const failure = await host
        .submit('cleanup-wire', '执行任务', 'workspace-write')
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(AggregateError);
      const errors = (failure as AggregateError).errors;
      expect(errors[0]).toBe(attachFailure);
      expect(errors[1]).toBeInstanceOf(AggregateError);
      expect(leafErrors(errors[1])).toEqual([dataCloseFailure]);
      expect((failure as Error & { cause?: unknown }).cause).toBe(attachFailure);
      expect(dataClosed).toBe(1);
      expect(host.runBudget.active).toBe(0);
      expect(host.sessions.require('cleanup-wire').phase).toBe('idle');
    },
    { pluginCatalog: catalog, pluginContributions: registry },
  );
});

it.each(['同步', '异步'] as const)(
  'agent 已启动后附件%s关闭失败，仍释放所有状态并拉起积压输入',
  async (mode) => {
    const transport = gatedTransport();
    const registry = createPluginContributionRegistry();
    const closeFailure = new Error(`ATTACHMENT_${mode}_CLOSE_FAILED`);
    const runs: RunContext[] = [];
    let attachmentClosed = 0;
    let dataClosed = 0;
    registry.register(plugin, 'lifecycle', 'cleanup-wire', {
      openRun: () => ({
        close() {
          dataClosed += 1;
        },
      }),
    });
    registry.register(plugin, 'run', 'cleanup-wire', {
      materialize: async () => ({}),
      attach: async (context: PluginRunAttachmentContext) => {
        runs.push(context.run);
        const ordinal = runs.length;
        return {
          config: context.config,
          close() {
            attachmentClosed += 1;
            if (ordinal !== 1) {
              return;
            }
            if (mode === '同步') {
              throw closeFailure;
            }
            return Promise.reject(closeFailure);
          },
        };
      },
    });

    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('cleanup-wire', 'w1');

        await host.submit('cleanup-wire', '第一句', 'workspace-write');
        await waitFor('第一轮进入模型端点', () => transport.requests.length === 1);
        const firstJournal = host.journalOf('cleanup-wire', runs[0]!.runId);
        const pending = host.requests.parkInput('cleanup-wire', 'pending', {
          type: 'input',
          prompt: '待清理的问题',
        });
        await host.submit('cleanup-wire', '第二句', 'workspace-write');
        expect(host.sessions.queueOf('cleanup-wire')).toHaveLength(1);
        expect(host.requests.list('cleanup-wire')).toHaveLength(1);

        transport.release();
        await waitFor('积压输入进入模型端点', () => transport.requests.length === 2);
        await waitFor(
          '两轮全部收场',
          () =>
            host.sessions.require('cleanup-wire').phase === 'idle' && host.runBudget.active === 0,
        );

        expect(attachmentClosed).toBe(2);
        expect(dataClosed).toBe(2);
        expect(host.requests.list('cleanup-wire')).toEqual([]);
        await expect(pending).resolves.toEqual({ outcome: 'cancelled' });
        expect(host.sessions.queueOf('cleanup-wire')).toEqual([]);
        expect(runs).toHaveLength(2);
        expect(runs.every((run) => run.disposed && run.session.disposed)).toBe(true);
        const replacementJournal = host.journalOf('cleanup-wire', 'replacement');
        expect(replacementJournal).not.toBe(firstJournal);
        expect(replacementJournal.runId).toBe('replacement');
      },
      { pluginCatalog: catalog, pluginContributions: registry, transport },
    );
  },
);
