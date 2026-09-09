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
it('Agent 协作入口跟随团队能力启停', () => {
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
});
