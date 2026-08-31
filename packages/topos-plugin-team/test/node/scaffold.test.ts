import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
} from '@topos/core';
import { TEAM_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import { parseTeamConfig, assertTeamExpertsExist } from '@/index';
import { subagentWorkspaceScaffold } from '@topos/plugin-subagent/node';

it('真实注册的样例目录只返回声明，模板可由所属协议解析', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-scaffold-'));
  const process = createProcessContext({ home, homedir: home });
  const registry = createKernelPluginRegistry();
  try {
    await activateKernelPluginDefinition(registry, TEAM_BUILTIN_PLUGIN, { provenance: 'builtin' });
    expect(registry.capabilities[0]?.contribution.environment?.map((item) => item.key)).toEqual([
      'TOPOS_TEAM',
    ]);
    const control = registry.controlMethods.find(
      (one) => one.contribution.catalog === 'workspace-scaffold',
    );
    expect(control).toBeDefined();
    const before = await readdir(home, { recursive: true });
    const plans = (await control?.contribution.run({ process, adapters: {} }, {})) as readonly {
      path: string;
      contents: string;
    }[];
    expect(await readdir(home, { recursive: true })).toEqual(before);
    const team = parseTeamConfig(
      plans.find((plan) => plan.path === 'teams/demo/TEAM.md')?.contents ?? '',
      'demo',
    );
    const known = subagentWorkspaceScaffold().map(
      (plan) =>
        plan.path
          .split('/')
          .at(-1)
          ?.replace(/\.json$/u, '') ?? '',
    );
    expect(() => assertTeamExpertsExist(team, known)).not.toThrow();
    expect(team.members.length).toBeGreaterThan(0);
  } finally {
    registry.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
