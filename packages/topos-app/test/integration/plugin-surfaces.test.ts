import { expect, it } from 'vitest';
import { activePluginSurfaces } from '@/app/routing/plugin-surfaces';
it('插件启停决定注册入口', () => {
  expect(activePluginSurfaces([])).toEqual([]);
  const capability = {
    id: 'wiki',
    packageName: '@topos/plugin-wiki',
    enabled: true,
    selfEnabled: true,
  };
  expect(activePluginSurfaces([capability]).map((surface) => surface.id)).toEqual(['wiki']);
  expect(activePluginSurfaces([{ ...capability, enabled: false }])).toEqual([]);
});
it('定时任务入口同样由插件启停决定', () => {
  const capability = {
    id: 'automation',
    packageName: '@topos/plugin-automation',
    enabled: true,
    selfEnabled: true,
  };
  expect(activePluginSurfaces([capability]).map((surface) => surface.id)).toEqual(['automation']);
  expect(activePluginSurfaces([{ ...capability, enabled: false }])).toEqual([]);
});
it('智能体入口在团队或运行时任一启用时保留', () => {
  const capability = {
    id: 'team',
    packageName: '@topos/plugin-team',
    enabled: true,
    selfEnabled: true,
  };
  const surfaces = activePluginSurfaces([capability]);
  expect(surfaces.map((surface) => surface.id)).toEqual(['agent-collaboration']);
  expect(surfaces[0]?.layout).toBe('workbench');
  expect(activePluginSurfaces([{ ...capability, enabled: false }])).toEqual([]);
  const runtime = {
    ...capability,
    id: 'external-agent',
    packageName: '@topos/plugin-external-agent',
  };
  expect(activePluginSurfaces([runtime]).map((surface) => surface.id)).toEqual([
    'agent-collaboration',
  ]);
  expect(activePluginSurfaces([{ ...capability, enabled: false }, runtime]).length).toBe(1);
  expect(activePluginSurfaces([{ ...runtime, enabled: false }])).toEqual([]);
});
