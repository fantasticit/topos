import { afterEach, describe, expect, it } from 'vitest';

import type { RunContext } from '@topos/core';
import type { PluginScopeContext } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openReplSession } from '@/commands/repl-session.js';
import { runReplLoop } from '@/repl/loop.js';

import { fakeModel, makeHome, saysTurn, type TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];
const SILENT = { out: () => undefined, err: () => undefined };

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
});

function closeCountingRegistry(closed: () => void) {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/user-runtime-close', version: '1.0.0', generation: 1 },
    'lifecycle',
    'user-runtime',
    {
      openUser: () => ({ close: closed }),
    },
  );
  return registry;
}

function leafErrors(error: unknown): readonly unknown[] {
  return error instanceof AggregateError ? error.errors.flatMap(leafErrors) : [error];
}

function tempHome(): TempHome {
  const home = makeHome();
  homes.push(home);
  return home;
}

describe('命令行真实收场关闭通用插件用户作用域', () => {
  it('一次性 connector 完成后把用户 runtime 精确关闭一次', async () => {
    const home = tempHome();
    let closed = 0;
    const pluginContributions = closeCountingRegistry(() => {
      closed += 1;
    });

    const code = await runCli(['run', '执行任务'], SILENT, {
      env: home.env(),
      connect: createInProcessConnector({
        modelTransport: fakeModel([saysTurn('已完成')]),
        pluginContributions,
      }),
    });

    expect(code).toBe(0);
    expect(closed).toBe(1);
  });

  it('持续 REPL dispose 两次仍把用户 runtime 精确关闭一次', async () => {
    const home = tempHome();
    let closed = 0;
    const pluginContributions = closeCountingRegistry(() => {
      closed += 1;
    });
    const session = await openReplSession({
      env: home.env(),
      sessionId: 'scope-finalization',
      modelTransport: fakeModel([saysTurn('已完成')]),
      pluginContributions,
    });
    let cursor = 0;
    await runReplLoop({
      io: SILENT,
      readLine: async () => ['执行任务', undefined][cursor++],
      session,
    });

    expect(closed).toBe(0);
    await session.dispose();
    await session.dispose();
    expect(closed).toBe(1);
  });

  it('connector 保留 serveRun 首因与用户作用域收场错误，仍 dispose core runtime', async () => {
    const home = tempHome();
    const serveFailure = new Error('SERVE_FAILED');
    const userFailure = new Error('USER_CLOSE_FAILED');
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/connector-cleanup', version: '1.0.0', generation: 1 };
    let capturedRun: RunContext | undefined;
    registry.register(plugin, 'lifecycle', 'cleanup', {
      openUser: () => ({
        close() {
          throw userFailure;
        },
      }),
      openRun: (context: PluginScopeContext<'run'>) => {
        capturedRun = context.platform
          .capability<{ current(): RunContext }>('run.context')
          ?.current();
        return { close() {} };
      },
    });
    const connector = createInProcessConnector({
      modelTransport: fakeModel([saysTurn('已完成')]),
      pluginContributions: registry,
      now: () => {
        if (capturedRun !== undefined) {
          throw serveFailure;
        }
        return 1;
      },
    });
    const connection = await connector({
      runId: 'connector-cleanup',
      sessionId: 'connector-cleanup',
      prompt: '执行任务',
      maxTurns: undefined,
      env: home.env(),
      homedir: home.home,
    });

    const failure = await connection.finished.catch((error: unknown) => error);
    await connection.client.close();

    expect(failure).toBeInstanceOf(AggregateError);
    expect(leafErrors(failure)).toEqual([serveFailure, userFailure]);
    expect((failure as Error & { cause?: unknown }).cause).toBe(serveFailure);
    expect(capturedRun?.session.workspace.process.disposed).toBe(true);
  });

  it('REPL 作用域逐层收场失败时仍 dispose 全部 core context 并汇总异常', async () => {
    const home = tempHome();
    const failures = {
      session: new Error('SESSION_CLOSE_FAILED'),
      workspace: new Error('WORKSPACE_CLOSE_FAILED'),
      user: new Error('USER_CLOSE_FAILED'),
    };
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/repl-cleanup', version: '1.0.0', generation: 1 };
    let capturedRun: RunContext | undefined;
    registry.register(plugin, 'lifecycle', 'cleanup', {
      openUser: () => ({
        close() {
          throw failures.user;
        },
      }),
      openWorkspace: () => ({
        close() {
          throw failures.workspace;
        },
      }),
      openSession: () => ({
        close() {
          throw failures.session;
        },
      }),
      openRun: (context: PluginScopeContext<'run'>) => {
        capturedRun = context.platform
          .capability<{ current(): RunContext }>('run.context')
          ?.current();
        return { close() {} };
      },
    });
    const session = await openReplSession({
      env: home.env(),
      sessionId: 'repl-cleanup',
      modelTransport: fakeModel([saysTurn('已完成')]),
      pluginContributions: registry,
    });
    let cursor = 0;
    await runReplLoop({
      io: SILENT,
      readLine: async () => ['执行任务', undefined][cursor++],
      session,
    });

    const failure = await Promise.resolve(session.dispose()).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect(leafErrors(failure)).toEqual([failures.session, failures.workspace, failures.user]);
    expect(capturedRun?.session.disposed).toBe(true);
    expect(capturedRun?.session.workspace.disposed).toBe(true);
    expect(capturedRun?.session.workspace.process.disposed).toBe(true);
  });
});
