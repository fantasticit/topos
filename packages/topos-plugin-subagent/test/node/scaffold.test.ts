import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
} from '@topos/core';
import { SUBAGENT_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { parseExpertConfig } from '@topos/core';

it('真实注册的样例目录只返回声明，模板可由所属协议解析', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-scaffold-'));
  const process = createProcessContext({ home, homedir: home });
  const registry = createKernelPluginRegistry();
  try {
    await activateKernelPluginDefinition(registry, SUBAGENT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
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
    const experts = plans.map((plan) =>
      parseExpertConfig(
        plan.contents,
        plan.path
          .split('/')
          .at(-1)
          ?.replace(/\.json$/u, '') ?? '',
      ),
    );
    expect(experts).toHaveLength(2);
    expect(experts[0]?.tools).not.toContain('Write');
    expect(experts[0]?.tools).not.toContain('Bash');
    expect(experts[1]?.tools).toContain('Write');
  } finally {
    registry.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
