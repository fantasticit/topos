import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import type {
  AgentConfig,
  ModelStreamChunk,
  ModelTransport,
  RunContext,
  Tool,
  TransportRequest,
} from '@topos/core';
import type { PluginRunAttachmentContext } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { createAgentRunBody, createTurnRunBody } from '@/commands/runtime-run-body.js';
import { openProcess, openSession, openWorkspace } from '@/commands/runtime-scopes.js';

function sayingTransport(onRequest?: (request: TransportRequest) => void): ModelTransport {
  return {
    id: 'cleanup-wire',
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      onRequest?.(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

it('命令行在模型起跑前按通用运行附件协议完成 ready，并在结束后关闭', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-run-ready-'));
  const phases: string[] = [];
  let readyToolCount = 0;
  const registry = createPluginContributionRegistry();
  const plugin = { id: '@fixture/run-ready', version: '1.0.0', generation: 1 };
  registry.register(plugin, 'run', 'ready-wire', {
    materialize: async () => ({}),
    attach: async (context: PluginRunAttachmentContext) => ({
      config: context.config,
      ready(agent: { readonly tools: readonly Tool[] }, config: AgentConfig) {
        readyToolCount = agent.tools.length;
        phases.push(`ready:${config.modelName}`);
      },
      close() {
        phases.push('closed');
      },
    }),
  });
  const runtime = openProcess({
    home,
    homedir: home,
    env: {},
    modelTransport: sayingTransport(() => phases.push('model')),
  });
  try {
    const body = createAgentRunBody({
      runtime,
      userId: 'local',
      workspaceId: 'default',
      sessionId: 'ready-wire',
      runId: 'run-1',
      modelName: 'test-model',
      prompt: '执行任务',
      sandboxMode: 'read-only',
      requiredEnforcement: 'full',
      pluginContributions: registry,
    });

    await expect(
      body({
        signal: new AbortController().signal,
        emit() {},
        ask: async () => ({ type: 'input', outcome: 'cancelled' }),
      }),
    ).resolves.toMatchObject({ status: 'ok' });
    expect(readyToolCount).toBeGreaterThan(0);
    expect(phases).toEqual(['ready:test-model', 'model', 'closed']);
  } finally {
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

function leafErrors(error: unknown): readonly unknown[] {
  return error instanceof AggregateError ? error.errors.flatMap(leafErrors) : [error];
}

it('运行与多项清理同时失败时保留运行首因并释放完整运行层', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-run-cleanup-'));
  const runFailure = new Error('RUN_FAILED');
  const attachmentFailure = new Error('ATTACHMENT_CLOSE_FAILED');
  const dataCloseFailure = new Error('DATA_RUN_CLOSE_FAILED');
  const registry = createPluginContributionRegistry();
  const plugin = { id: '@fixture/run-cleanup', version: '1.0.0', generation: 1 };
  let attachmentClosed = 0;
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
    attach: async ({ config }: { config: { agentExtensions?: readonly (() => unknown)[] } }) => ({
      config: {
        ...config,
        agentExtensions: [
          ...(config.agentExtensions ?? []),
          () => {
            throw runFailure;
          },
        ],
      },
      close() {
        attachmentClosed += 1;
        throw attachmentFailure;
      },
    }),
  });
  const runtime = openProcess({
    home,
    homedir: home,
    env: {},
    modelTransport: sayingTransport(),
  });
  const workspace = await openWorkspace(runtime, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const session = openSession(workspace, 'cleanup-wire');
  const phases: string[] = [];
  let releasedDisposed = false;
  try {
    const body = createTurnRunBody({
      session,
      runId: 'run-1',
      modelName: 'test-model',
      prompt: '执行任务',
      sandboxMode: 'read-only',
      requiredEnforcement: 'full',
      pluginContributions: registry,
      observeRun(phase, run) {
        phases.push(phase);
        if (phase === 'released') {
          releasedDisposed = run.disposed;
        }
      },
    });

    const failure = await body({
      signal: new AbortController().signal,
      emit() {},
      ask: async () => ({ type: 'input', outcome: 'cancelled' }),
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    const errors = (failure as AggregateError).errors;
    expect(errors[0]).toBe(runFailure);
    expect(leafErrors(errors[1])).toEqual([attachmentFailure]);
    expect(leafErrors(errors[2])).toEqual([dataCloseFailure]);
    expect((failure as Error & { cause?: unknown }).cause).toBe(runFailure);
    expect(attachmentClosed).toBe(1);
    expect(dataClosed).toBe(1);
    expect(phases).toEqual(['opened', 'released']);
    expect(releasedDisposed).toBe(true);
  } finally {
    session.dispose();
    workspace.dispose();
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('一次性正文与会话、工作区关闭同时失败时保留正文首因并释放全部层级', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-agent-cleanup-'));
  const runFailure = new Error('AGENT_BODY_FAILED');
  const sessionFailure = new Error('SESSION_CLOSE_FAILED');
  const workspaceFailure = new Error('WORKSPACE_CLOSE_FAILED');
  const registry = createPluginContributionRegistry();
  const plugin = { id: '@fixture/agent-cleanup', version: '1.0.0', generation: 1 };
  const closed = { attachment: 0, run: 0, session: 0, workspace: 0 };
  let capturedRun: RunContext | undefined;
  registry.register(plugin, 'lifecycle', 'cleanup-wire', {
    openWorkspace: () => ({
      close() {
        closed.workspace += 1;
        throw workspaceFailure;
      },
    }),
    openSession: () => ({
      close() {
        closed.session += 1;
        throw sessionFailure;
      },
    }),
    openRun: () => ({
      close() {
        closed.run += 1;
      },
    }),
  });
  registry.register(plugin, 'run', 'cleanup-wire', {
    materialize: async () => ({}),
    attach: async (context: PluginRunAttachmentContext) => {
      capturedRun = context.run;
      return {
        config: {
          ...context.config,
          agentExtensions: [
            ...(context.config.agentExtensions ?? []),
            () => {
              throw runFailure;
            },
          ],
        },
        close() {
          closed.attachment += 1;
        },
      };
    },
  });
  const runtime = openProcess({
    home,
    homedir: home,
    env: {},
    modelTransport: sayingTransport(),
  });
  try {
    const body = createAgentRunBody({
      runtime,
      userId: 'local',
      workspaceId: 'default',
      sessionId: 'cleanup-wire',
      runId: 'run-1',
      modelName: 'test-model',
      prompt: '执行任务',
      sandboxMode: 'read-only',
      requiredEnforcement: 'full',
      pluginContributions: registry,
    });

    const failure = await body({
      signal: new AbortController().signal,
      emit() {},
      ask: async () => ({ type: 'input', outcome: 'cancelled' }),
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors[0]).toBe(runFailure);
    expect((failure as Error & { cause?: unknown }).cause).toBe(runFailure);
    expect(leafErrors(failure)).toEqual([runFailure, sessionFailure, workspaceFailure]);
    expect(closed).toEqual({ attachment: 1, run: 1, session: 1, workspace: 1 });
    expect(capturedRun?.disposed).toBe(true);
    expect(capturedRun?.session.disposed).toBe(true);
    expect(capturedRun?.session.workspace.disposed).toBe(true);
  } finally {
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('一次性成功路径精确关闭一遍运行、会话与工作区资源', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-agent-cleanup-'));
  const registry = createPluginContributionRegistry();
  const plugin = { id: '@fixture/agent-cleanup-success', version: '1.0.0', generation: 1 };
  const closed = { attachment: 0, run: 0, session: 0, workspace: 0 };
  let capturedRun: RunContext | undefined;
  registry.register(plugin, 'lifecycle', 'cleanup-wire', {
    openWorkspace: () => ({ close: () => void (closed.workspace += 1) }),
    openSession: () => ({ close: () => void (closed.session += 1) }),
    openRun: () => ({ close: () => void (closed.run += 1) }),
  });
  registry.register(plugin, 'run', 'cleanup-wire', {
    materialize: async () => ({}),
    attach: async (context: PluginRunAttachmentContext) => {
      capturedRun = context.run;
      return {
        config: context.config,
        close: () => void (closed.attachment += 1),
      };
    },
  });
  const runtime = openProcess({
    home,
    homedir: home,
    env: {},
    modelTransport: sayingTransport(),
  });
  try {
    const body = createAgentRunBody({
      runtime,
      userId: 'local',
      workspaceId: 'default',
      sessionId: 'cleanup-wire',
      runId: 'run-1',
      modelName: 'test-model',
      prompt: '执行任务',
      sandboxMode: 'read-only',
      requiredEnforcement: 'full',
      pluginContributions: registry,
    });

    await expect(
      body({
        signal: new AbortController().signal,
        emit() {},
        ask: async () => ({ type: 'input', outcome: 'cancelled' }),
      }),
    ).resolves.toMatchObject({ status: 'ok' });
    expect(closed).toEqual({ attachment: 1, run: 1, session: 1, workspace: 1 });
    expect(capturedRun?.disposed).toBe(true);
    expect(capturedRun?.session.disposed).toBe(true);
    expect(capturedRun?.session.workspace.disposed).toBe(true);
  } finally {
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
