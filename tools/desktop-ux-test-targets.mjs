/** 桌面入口与弹窗的真实浏览器回归。 */
export const DESKTOP_UX_TEST_TARGETS = [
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
