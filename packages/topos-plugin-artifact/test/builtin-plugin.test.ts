import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { ARTIFACT_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('artifact 纵向定义', () => {
  it('canonical owner同时贡献运行面与顶层命令，卸载同时摘除', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, ARTIFACT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(registrar.capabilities.map((one) => one.contribution.id)).toEqual(['artifact']);
    expect(registrar.cliCommands.map((one) => one.command.name)).toEqual(['artifact', 'library']);
    expect(registrar.promptDirectories).toHaveLength(1);
    expect(registrar.runtimeContexts).toHaveLength(1);
    registrar.dispose();
    expect(registrar.cliCommands).toEqual([]);
    expect(registrar.runtimeContexts).toEqual([]);
  });
});
