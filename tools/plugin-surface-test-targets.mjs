/** 通用插件表面的主题提交、图片背景和路由高度都需真实浏览器回归。 */
const SURFACE_BROWSER_TESTS = [
  'test/integration/plugin-appearance-iframe.browser.test.ts',
  'test/integration/plugin-loading-preview.browser.test.ts',
  'test/integration/plugin-route-themes.browser.test.ts',
];

export const PLUGIN_SURFACE_TEST_TARGETS = [
  ...['model/notifications.ts', 'ui/CalendarReminders.tsx'].map((file) => [
    `packages/topos-plugin-calendar/src/surface/${file}`,
    ['test/surface/ui/calendar-reminders.test.tsx', 'test/surface/standalone.test.tsx'],
  ]),
  [
    'packages/topos-app/src/app/composition/PluginFeedback.tsx',
    ['test/app/routing/plugin-surface-host.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/routing/plugin-surface-notifications.ts',
    [
      'test/app/routing/plugin-surface-notifications.test.ts',
      'test/app/routing/plugin-surface-host.test.tsx',
    ],
  ],
  // 日历正文从读取贯穿存储、响应与真实插件挂载入口，覆盖表格及系统链接打开。
  ...[
    'surface/ui/CalendarBody.tsx',
    'surface/ui/CalendarLinks.tsx',
    'surface/ui/CalendarItems.tsx',
    'surface/ui/calendar-body.module.css',
    'surface/ui/calendar.module.css',
    'surface/data/calendar-response.ts',
    'surface/standalone.tsx',
  ].map((file) => [
    `packages/topos-plugin-calendar/src/${file}`,
    [
      'test/surface/ui/calendar-rich-body.test.tsx',
      'test/surface/ui/calendar-items.test.tsx',
      'test/surface/ui/calendar-title.test.tsx',
      'test/surface/ui/calendar-page.test.tsx',
      'test/surface/data/calendar-response.test.ts',
      'test/surface/standalone.test.tsx',
    ],
  ]),
  ...['plugin-surface-token.ts', 'plugin-surface-session.ts', 'plugin-surface-request.ts'].map(
    (file) => [
      `packages/topos-app/src/app/routing/${file}`,
      [
        'test/app/routing/plugin-surface-token.test.ts',
        'test/app/routing/plugin-surface-session.test.ts',
        'test/app/routing/plugin-surface-renewal.test.tsx',
        'test/app/routing/plugin-surface-host.test.tsx',
        'test/app/routing/plugin-surface-notifications.test.ts',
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
      ...SURFACE_BROWSER_TESTS,
    ],
  ],
  [
    'packages/topos-app/src/app/routing/plugin-surface-host.module.css',
    [
      'test/app/routing/plugin-surface-host.test.tsx',
      'test/shared/theme/tone-tokens-defined.test.ts',
      'test/integration/composer-popover.browser.test.ts',
      ...SURFACE_BROWSER_TESTS,
    ],
  ],
];
