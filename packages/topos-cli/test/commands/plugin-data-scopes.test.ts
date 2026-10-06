import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import { createPluginContributionRegistry, ScopeExpiredError } from '@topos/plugin-runtime';

import {
  closeCliPluginDataScopes,
  closeCliPluginSessionScope,
  closeCliPluginWorkspaceScope,
  openCliPluginRunScope,
} from '@/commands/plugin-data-scopes.js';

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true }))));

function leafErrors(error: unknown): readonly unknown[] {
  return error instanceof AggregateError ? error.errors.flatMap(leafErrors) : [error];
}

describe('CLI 插件四层生命周期', () => {
  it('持续会话的多轮共享 session，关闭 workspace 会排空 session/run', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-cli-plugin-scope-'));
    roots.push(home);
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'u1',
      workspaceId: 'w1',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const registry = createPluginContributionRegistry();
    const provider = { id: '@fixture/provider', version: '0.0.1', generation: 1 };
    const consumer = { id: '@fixture/consumer', version: '0.0.1', generation: 1 };
    const slot = '@fixture/executors';
    registry.register(provider, 'provided-slot', slot, {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(consumer, 'consumed-slot', slot, {
      provider: true,
    });
    const run = await openCliPluginRunScope(session, 'r1', registry);
    const lease = run?.extensionSlots.consumers(slot)[0];

    const closingSession = closeCliPluginSessionScope(session);
    await Promise.resolve();
    expect(() => lease?.value()).toThrowError(ScopeExpiredError);
    await run?.close();
    await closingSession;
    await closeCliPluginWorkspaceScope(workspace);
    await closeCliPluginDataScopes(process);
    session.dispose();
    workspace.dispose();
    process.dispose();
  });

  it('同一轮启用集合同时裁掉 Team、Subagent、Memory 的 run lifecycle 与 executor slot', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-cli-plugin-enabled-'));
    roots.push(home);
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'u1',
      workspaceId: 'w1',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const registry = createPluginContributionRegistry();
    const provider = { id: '@fixture/provider', version: '0.0.1', generation: 1 };
    const slot = '@fixture/executors';
    const disabled = ['@topos/plugin-team', '@topos/plugin-subagent', '@topos/plugin-memory'].map(
      (id) => ({ id, version: '0.0.1', generation: 1 }),
    );
    let opened = 0;
    registry.register(provider, 'provided-slot', slot, {
      cardinality: 'many',
      scope: 'run',
    });
    for (const plugin of disabled) {
      registry.register(plugin, 'lifecycle', 'main', {
        openRun: () => {
          opened += 1;
          return { close: () => undefined };
        },
      });
      registry.register(plugin, 'consumed-slot', slot, {
        pluginId: plugin.id,
      });
    }

    const run = await openCliPluginRunScope(
      session,
      'r-disabled',
      registry,
      undefined,
      new Set([provider.id]),
    );
    expect(opened).toBe(0);
    expect(run?.extensionSlots.consumers(slot)).toEqual([]);

    await run?.close();
    await closeCliPluginSessionScope(session);
    await closeCliPluginWorkspaceScope(workspace);
    await closeCliPluginDataScopes(process);
    session.dispose();
    workspace.dispose();
    process.dispose();
  });

  it('session 与 workspace 收场失败时仍关闭 user，并按逆序汇总异常', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-cli-plugin-close-failure-'));
    roots.push(home);
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'u1',
      workspaceId: 'w1',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@topos/plugin-test', version: '0.0.1', generation: 1 };
    const closed: string[] = [];
    const failures = {
      session: new Error('session close failed'),
      workspace: new Error('workspace close failed'),
      user: new Error('user close failed'),
    };
    registry.register(plugin, 'lifecycle', 'main', {
      openUser: () => ({
        close() {
          closed.push('user');
          throw failures.user;
        },
      }),
      openWorkspace: () => ({
        close() {
          closed.push('workspace');
          throw failures.workspace;
        },
      }),
      openSession: () => ({
        close() {
          closed.push('session');
          throw failures.session;
        },
      }),
    });

    const run = await openCliPluginRunScope(session, 'r1', registry);
    await run?.close();

    const failure = await closeCliPluginDataScopes(process).catch((error: unknown) => error);

    expect(closed).toEqual(['session', 'workspace', 'user']);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(leafErrors(failure)).toEqual([failures.session, failures.workspace, failures.user]);

    session.dispose();
    workspace.dispose();
    process.dispose();
  });
});
