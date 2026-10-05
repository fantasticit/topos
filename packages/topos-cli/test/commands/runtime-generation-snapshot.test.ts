import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import type { PluginRunAttachmentContext } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { createTurnRunBody } from '@/commands/runtime-run-body.js';
import { openProcess, openSession, openWorkspace } from '@/commands/runtime-scopes.js';

const PLUGIN = { id: '@fixture/generation', version: '1.0.0', generation: 1 } as const;

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'generation-snapshot',
    requests,
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '完成' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

async function withRun(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  execute: (input: {
    readonly run: ReturnType<typeof createTurnRunBody>;
    readonly transport: ReturnType<typeof recordingTransport>;
  }) => Promise<void>,
): Promise<void> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-generation-'));
  const transport = recordingTransport();
  const process = openProcess({ home, homedir: home, env: {}, modelTransport: transport });
  const workspace = await openWorkspace(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const session = openSession(workspace, 'generation-snapshot');
  try {
    await execute({
      transport,
      run: createTurnRunBody({
        session,
        runId: 'run-1',
        modelName: 'test-model',
        prompt: '执行任务',
        sandboxMode: 'read-only',
        requiredEnforcement: 'full',
        pluginContributions: registry,
      }),
    });
  } finally {
    session.dispose();
    workspace.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
}

function invoke(run: ReturnType<typeof createTurnRunBody>): Promise<unknown> {
  return run({
    signal: new AbortController().signal,
    emit() {},
    ask: async () => ({ type: 'input', outcome: 'cancelled' }),
  });
}

it('CLI 在 materialize 等待期间 generation 漂移会在打开作用域前失败', async () => {
  const registry = createPluginContributionRegistry();
  const entered = deferred();
  const finish = deferred();
  let opened = 0;
  registry.register(PLUGIN, 'lifecycle', 'generation', {
    openRun: () => {
      opened += 1;
      return { close() {} };
    },
  });
  registry.register(PLUGIN, 'run', 'generation', {
    async materialize() {
      entered.resolve();
      await finish.promise;
      return {};
    },
  });

  await withRun(registry, async ({ run, transport }) => {
    const running = invoke(run);
    await entered.promise;
    await registry.drain(PLUGIN);
    const next = { ...PLUGIN, generation: 2 };
    registry.beginActivation(next);
    registry.register(next, 'run', 'generation', { materialize: async () => ({}) });
    await registry.completeActivation(next);
    finish.resolve();

    await expect(running).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(opened).toBe(0);
    expect(transport.requests).toHaveLength(0);
  });
});

it('CLI 在 attachment ready 等待期间 generation 漂移会完整回滚且不请求模型', async () => {
  const registry = createPluginContributionRegistry();
  const entered = deferred();
  const finish = deferred();
  const closed = { attachment: 0, data: 0 };
  let secondReady = 0;
  registry.register(PLUGIN, 'lifecycle', 'generation', {
    openRun: () => ({ close: () => void (closed.data += 1) }),
  });
  registry.register(PLUGIN, 'run', 'generation', {
    materialize: async () => ({}),
    attach: async (context: PluginRunAttachmentContext) => ({
      config: context.config,
      async ready() {
        entered.resolve();
        await finish.promise;
      },
      close: () => void (closed.attachment += 1),
    }),
  });
  registry.register(PLUGIN, 'run', 'second', {
    materialize: async () => ({}),
    attach: async (context: PluginRunAttachmentContext) => ({
      config: context.config,
      ready() {
        secondReady += 1;
      },
      close: () => void (closed.attachment += 1),
    }),
  });

  await withRun(registry, async ({ run, transport }) => {
    const running = invoke(run);
    await entered.promise;
    const draining = registry.drain(PLUGIN);
    finish.resolve();
    await draining;

    await expect(running).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(secondReady).toBe(0);
    expect(closed).toEqual({ attachment: 2, data: 1 });
    expect(transport.requests).toHaveLength(0);
  });
});
