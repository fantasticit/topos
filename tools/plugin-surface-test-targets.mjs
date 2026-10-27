/** 通用插件表面由宿主用例真实渲染；首帧主题提交与图片背景另需浏览器回归。 */
const THEME_BROWSER_TESTS = [
  'test/integration/plugin-appearance-iframe.browser.test.ts',
  'test/integration/plugin-route-themes.browser.test.ts',
];

export const PLUGIN_SURFACE_TEST_TARGETS = [
  ...['plugin-surface-token.ts', 'plugin-surface-session.ts', 'plugin-surface-request.ts'].map(
    (file) => [
      `packages/topos-app/src/app/routing/${file}`,
      [
        'test/app/routing/plugin-surface-token.test.ts',
        'test/app/routing/plugin-surface-session.test.ts',
        'test/app/routing/plugin-surface-renewal.test.tsx',
        'test/app/routing/plugin-surface-host.test.tsx',
      ],
    ],
  ),
  ...[
    'plugin-appearance-preview.html',
    'plugin-appearance-preview.tsx',
    'plugin-appearance-react-surface.html',
    'plugin-appearance-react-surface.tsx',
    'plugin-appearance-surface.html',
    'plugin-appearance-surface.ts',
  ].map((file) => [
    `packages/topos-app/test/${file}`,
    ['test/integration/plugin-appearance-iframe.browser.test.ts'],
  ]),
  [
    'packages/topos-app/src/platform/host/plugin-topic-client.ts',
    [
      'test/platform/host/plugin-topic-bridge.test.ts',
      'test/app/routing/plugin-surface-topics.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/app/routing/plugin-surface-activity.ts',
    [
      'test/app/routing/plugin-surface-activity.test.ts',
      'test/app/routing/plugin-surface-host.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/routing/plugin-surface-topics.ts',
    [
      'test/app/routing/plugin-surface-topics.test.ts',
      'test/app/routing/EmbeddedPluginSurface.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/routing/PluginSurfaceEmbedded.tsx',
    ['test/app/routing/PluginSurfaceEmbedded.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/routing/EmbeddedPluginSurface.tsx',
    [
      'test/app/routing/EmbeddedPluginSurface.test.tsx',
      'test/app/routing/plugin-surface-host.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/routing/PluginSurfaceHost.tsx',
    [
      'test/app/routing/plugin-surface-host.test.tsx',
      'test/app/routing/plugin-surface-renewal.test.tsx',
      ...THEME_BROWSER_TESTS,
    ],
  ],
  [
    'packages/topos-app/src/app/routing/plugin-surface-host.module.css',
    [
      'test/app/routing/plugin-surface-host.test.tsx',
      'test/shared/theme/tone-tokens-defined.test.ts',
      ...THEME_BROWSER_TESTS,
    ],
  ],
];
