/** 路由缓存的状态与加载阈值有定向用例；容器样式影响整页布局，走完整应用回归。 */
export const PLUGIN_ROUTE_CACHE_FULL_COVERAGE = [
  'packages/topos-app/src/app/composition/WorkspaceRoutes.tsx',
  'packages/topos-app/src/app/composition/workspace-routes.module.css',
];

export const PLUGIN_ROUTE_CACHE_TEST_TARGETS = [
  ...[
    'plugin-route-cache-preview.html',
    'plugin-route-cache-preview.tsx',
    'plugin-route-cache-surface.ts',
  ].map((file) => [
    `packages/topos-app/test/${file}`,
    [
      'test/integration/plugin-loading-preview.browser.test.ts',
      'test/integration/plugin-route-themes.browser.test.ts',
    ],
  ]),
  [
    'packages/topos-app/src/app/composition/use-route-surface-cache.ts',
    [
      'test/app/composition/use-route-surface-cache.test.tsx',
      'test/integration/plugin-route.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/routing/use-delayed-surface-feedback.ts',
    [
      'test/app/routing/use-delayed-surface-feedback.test.tsx',
      'test/app/routing/plugin-surface-host.test.tsx',
    ],
  ],
];
