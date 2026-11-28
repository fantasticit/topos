import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import type {
  PluginRegistrar,
  PluginControlContribution,
  PluginAgentAccess,
  PluginBackgroundServiceContribution,
} from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
it('真实插件入口登记控制与后台，持久目标可读，关闭后不自动续跑', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-goal-wire-'));
  const runtime = createProcessContext({ home, env: {} });
  const contributions = new Map<string, unknown>();
  let submitted = 0;
  const agent = {
    session: () => ({ workspaceId: 'w', phase: 'idle', hasPendingInput: false }),
    listPending: () => [],
    submit: async () => {
      submitted++;
    },
    subscribe: () => () => {},
    cancel: () => {},
  } as unknown as PluginAgentAccess;
  const registrar = {
    register: (kind: string, id: string, value: unknown) => {
      contributions.set(`${kind}:${id}`, value);
    },
  } as unknown as PluginRegistrar;
  try {
    await plugin.activate(registrar);
    expect(contributions.get('surface:goal-controls')).toMatchObject({
      entry: 'dist/surface-app/embedded.js',
      export: 'mountPluginSurface',
      definition: { slot: 'composer-addon', layout: 'inline' },
    });
    const control = contributions.get('control:goal.set') as PluginControlContribution;
    const context = {
      home,
      runtime,
      userId: 'u',
      agent,
      models: { require: async () => {} },
      sessions: {
        exists: async () => true,
        list: async () => [],
        create: async () => {},
        phase: () => undefined,
      },
    };
    const state = await control.handle(context, 'goal.set', {
      workspaceId: 'w',
      sessionId: 's',
      value: { objective: '完成设计', maxTurns: 1, maxTokens: null, expectedRevision: 0 },
    });
    expect(submitted).toBe(1);
    expect(state).toMatchObject({ status: 'active', objective: '完成设计' });
    const background = contributions.get(
      'background-service:goal-controller',
    ) as PluginBackgroundServiceContribution;
    const handle = await background.start(context);
    const read = await control.handle(context, 'goal.read', { workspaceId: 'w', sessionId: 's' });
    expect(read).toMatchObject({ status: 'paused', reason: 'restart-review' });
    const complete = contributions.get('control:goal.complete') as PluginControlContribution;
    await complete.handle(context, 'goal.complete', { workspaceId: 'w', sessionId: 's' });
    expect(
      await control.handle(context, 'goal.read', { workspaceId: 'w', sessionId: 's' }),
    ).toMatchObject({ status: 'completed' });
    await handle.close();
    expect(submitted).toBe(1);
    expect(contributions.has('tool:goal_status')).toBe(true);
  } finally {
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
