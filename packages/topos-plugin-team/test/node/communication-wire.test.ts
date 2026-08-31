import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  applyKernelPluginRuntimeContexts,
  beginRun,
  createKernelPluginRegistry,
  createKernelPluginScopeManager,
  createProcessContext,
  installAgentExtensions,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import { WORK_BUILTIN_PLUGIN } from '@topos/plugin-work';
import { SUBAGENT_BUILTIN_PLUGIN } from '@topos/plugin-subagent';
import { createToolSuite } from '@core/composition/tools';
import { describe, expect, it } from 'vitest';
import { TEAM_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import { createNodeTeamSource } from '@/node/source';
import { TEAM_MEMBERS_SERVICE, type SessionMemberService } from '@/node/session-members';

describe('团队与共享通信真实装配', () => {
  it('最终插件扩展顺序在交出成员唤醒后仍保持协作接收者可投递', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-team-communication-wire-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
    });
    await process.docs.write(
      path.join(workspace.scope.paths.experts, 'worker.json'),
      JSON.stringify({ name: 'worker', description: 'Review', tools: ['Read'] }),
    );
    await createNodeTeamSource({ dir: workspace.scope.paths.teams }).save?.('review', {
      name: 'review',
      description: 'Review',
      leader: 'leader',
      charter: 'Review',
      members: [{ name: 'member', expert: 'worker' }],
    });
    const session = openSessionContext(workspace, { sessionId: 'leader-1' });
    const run = beginRun(session, { runId: 'one' });
    const registry = createKernelPluginRegistry();
    for (const definition of [WORK_BUILTIN_PLUGIN, SUBAGENT_BUILTIN_PLUGIN, TEAM_BUILTIN_PLUGIN]) {
      await activateKernelPluginDefinition(registry, definition, { provenance: 'builtin' });
    }
    const scopes = createKernelPluginScopeManager(registry);
    try {
      const scope = await scopes.open(run);
      const config = await applyKernelPluginRuntimeContexts(
        registry.runtimeContexts,
        run,
        { modelName: 'wire', deploymentMode: 'read-only', requiredEnforcement: 'partial' },
        {
          scope,
          onDispose: scope.onDispose,
          assets: async () => ({
            packages: [],
            experts: workspace.experts,
            selection: { kind: 'team', id: 'review' },
          }),
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            lastScheduledEpochMs: 1,
            pid: 1,
          }),
        },
      );
      const members = await scope.resolve<SessionMemberService>(TEAM_MEMBERS_SERVICE);
      members.pool
        .of(session.sessionId)
        .begin({ workId: 'work-1', member: 'member' })
        .settle({ status: 'completed' });
      const installed = installAgentExtensions(
        { run, config, suite: createToolSuite(run, config) },
        config.agentExtensions ?? [],
      );
      try {
        await installed.prepare();
        expect((await installed.claim(async () => [])()).map((event) => event.type)).toEqual([
          'member.wakeup',
        ]);
        expect(members.broker?.available(session.sessionId)).toBe(true);
      } finally {
        await installed.settle();
      }
    } finally {
      await scopes.dispose();
      registry.dispose();
      run.dispose();
      session.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
