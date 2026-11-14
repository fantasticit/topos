/** 桌面入口与弹窗的真实浏览器回归。 */
export const DESKTOP_UX_TEST_TARGETS = [
  ...[
    'packages/topos-app/src/app/composition/LaunchpadRipple.tsx',
    'packages/topos-app/src/app/composition/launchpad-ripple.module.css',
    'packages/topos-app/src/app/composition/launchpad-ripple.ts',
  ].map((file) => [file, ['test/integration/launchpad-ripple.browser.test.ts']]),
  [
    'packages/topos-app/src/shared/theme/native-chrome.css',
    [
      'test/integration/native-chrome-css.test.ts',
      'test/integration/native-selection.browser.test.ts',
      'test/integration/scrollbar-consistency.browser.test.ts',
    ],
  ],
  ...['tsx', 'html'].map((extension) => [
    `packages/topos-app/test/native-selection.${extension}`,
    ['test/integration/native-selection.browser.test.ts'],
  ]),
  [
    'packages/topos-app/src/features/preferences/ui/use-lazy-skin-preview.ts',
    [
      'test/features/preferences/ui/theme-preview-visibility.test.tsx',
      'test/features/preferences/ui/theme-preview-visibility.browser.test.ts',
    ],
  ],
  ...[
    'packages/topos-app/test/theme-preview-visibility.html',
    'packages/topos-app/test/theme-preview-visibility.fixture.tsx',
  ].map((file) => [
    file,
    ['test/features/preferences/ui/theme-preview-visibility.browser.test.ts'],
  ]),
  ['packages/topos-host/src/session-empty.ts', ['test/session-empty.test.ts']],
  [
    'packages/topos-app/src/app/composition/new-task.ts',
    [
      'test/app/composition/workspace-commands.test.ts',
      'test/app/composition/new-task-wire.test.tsx',
    ],
  ],
  ...['tsx', 'html'].map((extension) => [
    `packages/topos-app/test/desktop-ux-preview.${extension}`,
    ['test/integration/desktop-ux.browser.test.ts'],
  ]),
  [
    'packages/topos-app/src/features/connectors/ui/mcp-connector-setup.module.css',
    [
      'test/integration/desktop-ux.browser.test.ts',
      'test/integration/feishu-connector-setup.test.tsx',
    ],
  ],
];
