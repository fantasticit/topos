/** 通用插件表面由宿主用例真实渲染，覆盖骨架和嵌入式首批请求。 */
export const PLUGIN_SURFACE_TEST_TARGETS = [
  [
    'packages/topos-app/src/app/routing/EmbeddedPluginSurface.tsx',
    ['test/app/routing/plugin-surface-host.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/routing/PluginSurfaceHost.tsx',
    ['test/app/routing/plugin-surface-host.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/routing/plugin-surface-host.module.css',
    [
      'test/app/routing/plugin-surface-host.test.tsx',
      'test/shared/theme/tone-tokens-defined.test.ts',
    ],
  ],
];
