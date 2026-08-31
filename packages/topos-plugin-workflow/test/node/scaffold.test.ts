import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
} from '@topos/core';
import { WORKFLOW_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import { parseWorkflowTemplate } from '@/parse';

it('真实注册的样例目录只返回声明，模板可由所属协议解析', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-scaffold-'));
  const process = createProcessContext({ home, homedir: home });
  const registry = createKernelPluginRegistry();
  try {
    await activateKernelPluginDefinition(registry, WORKFLOW_BUILTIN_PLUGIN, {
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
    const first = plans[0];
    expect(first).toBeDefined();
    const template = parseWorkflowTemplate(first?.contents ?? '', 'look-first');
    expect(template.steps.length).toBeGreaterThan(1);
    expect(template.steps.some((step) => step.required === true)).toBe(true);
  } finally {
    registry.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
