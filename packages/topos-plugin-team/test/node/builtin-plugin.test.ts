import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { TEAM_BUILTIN_PLUGIN } from '@/node/builtin-plugin';

describe('团队纵向定义', () => {
  it('注册 canonical 目录、旧选择解析与会话服务，卸载一并摘除', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, TEAM_BUILTIN_PLUGIN, { provenance: 'builtin' });
    expect(registry.capabilities[0]?.contribution).toMatchObject({
      id: 'team',
      requires: ['work'],
    });
    expect(
      registry.controlMethods.find((one) => one.method === '@topos/plugin-team.resolve-selection')
        ?.contribution.catalog,
    ).toBe('asset-selection');
    expect(registry.scopedServices.some((one) => one.contribution.scope === 'session')).toBe(true);
    registry.dispose();
    expect(registry.controlMethods).toEqual([]);
  });
});
