/** 文件栏的组件行为、组合接线和真实窗口布局分别由三份用例覆盖。 */
export const WORKSPACE_FILE_BROWSER_TEST_TARGETS = [
  [
    'packages/topos-app/gallery/workspace-file-browser-preview.tsx',
    ['test/features/workspaces/ui/workspace-file-browser.browser.test.ts'],
  ],
  [
    'packages/topos-app/src/features/workspaces/data/workspace-browser-commands.ts',
    ['test/features/workspaces/ui/workspace-file-browser.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/workspaces/model/workspace-browser.ts',
    ['test/features/workspaces/ui/workspace-file-browser.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/workspaces/ui/WorkspaceFileBrowser.tsx',
    [
      'test/features/workspaces/ui/workspace-file-browser.test.tsx',
      'test/app/composition/workspace-file-browser-wire.test.tsx',
      'test/features/workspaces/ui/workspace-file-browser.browser.test.ts',
    ],
  ],
  // CSS 的几何关系须在浏览器内测量，组件模拟不能验证左右位置。
  [
    'packages/topos-app/src/features/workspaces/ui/workspace-file-browser.module.css',
    ['test/features/workspaces/ui/workspace-file-browser.browser.test.ts'],
  ],
];
