import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { SKILL_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('skill 纵向定义', () => {
  it('canonical owner同时贡献运行面与顶层命令，卸载同时摘除', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, SKILL_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(registrar.capabilities.map((one) => one.contribution.id)).toEqual(['skill']);
    expect(registrar.cliCommands.map((one) => one.command.name)).toEqual(['skill']);
    expect(registrar.promptDirectories).toHaveLength(1);
    expect(registrar.runtimeContexts).toHaveLength(1);
    expect(registrar.controlMethods.map((item) => item.contribution.name)).toEqual([
      'list',
      'read',
      'write',
      'remove',
      'install',
      'install-dir',
      'dormant',
      'reserved-command-names',
    ]);
    expect(registrar.controlMethods[0]?.contribution.catalog).toBe('skills');
    registrar.dispose();
    expect(registrar.cliCommands).toEqual([]);
    expect(registrar.runtimeContexts).toEqual([]);
  });
});
