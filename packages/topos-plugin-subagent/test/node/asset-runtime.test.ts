import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  beginRun,
  createKernelPluginRegistry,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type LoadedExpertPackage,
} from '@topos/core';
import { describe, expect, it } from 'vitest';
import { SUBAGENT_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('专家运行选择不能退化为其它包的首席角色', () => {
  it.each(['missing', 'team'])('持久选择指向 %s 时运行贡献明确拒绝', async (kind) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-expert-selection-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 'one' });
    const run = beginRun(session, { runId: 'first' });
    const registry = createKernelPluginRegistry();
    try {
      await activateKernelPluginDefinition(registry, SUBAGENT_BUILTIN_PLUGIN, {
        provenance: 'builtin',
      });
      const manifest = {
        id: 'team',
        kind: 'team' as const,
        source: path.join(home, 'expert.json'),
        lead: 'lead',
        members: [],
        agentsDir: 'agents',
        skillDirs: [],
        people: new Map(),
      };
      const lead = {
        source: path.join(home, 'lead.md'),
        name: 'lead',
        description: 'Lead',
        tools: ['Read'],
        body: 'Lead persona',
      };
      const packages: readonly LoadedExpertPackage[] = [
        {
          pluginId: 'fixture-team',
          root: home,
          manifest,
          roster: {
            manifest,
            lead,
            members: [],
            persona: { id: 'persona', body: lead.body, source: lead.source },
          },
        },
      ];
      const runtime = registry.runtimeContexts[0]?.contribution;
      expect(runtime).toBeDefined();
      await expect(
        runtime?.contribute({
          run,
          config: {
            modelName: 'wire',
            deploymentMode: 'read-only',
            requiredEnforcement: 'partial',
          },
          services: {
            assets: async () => ({ packages, selection: { kind: 'expert', id: kind } }),
            daemonHealth: () => ({
              state: 'running',
              reason: 'healthy',
              supervision: 'platform',
              lastScheduledEpochMs: 1,
              pid: 1,
            }),
          },
        }),
      ).rejects.toMatchObject({ code: 'SUMMON_NOT_FOUND' });
    } finally {
      registry.dispose();
      run.dispose();
      session.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
