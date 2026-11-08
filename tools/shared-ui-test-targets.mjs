import { existsSync } from 'node:fs';
import path from 'node:path';

const SOURCE = 'packages/topos-ui/src/';
const UI = '@topos/ui';
const APP = '@topos/app';

const paneTabs = [
  [UI, ['test/shared/ui/pane-tabs.test.ts']],
  [APP, ['test/integration/model-library.test.tsx']],
  ['@topos/plugin-automation', ['test/surface/ui/automation-card-identity.test.tsx']],
  ['@topos/plugin-calendar', ['test/surface/ui/calendar-page.test.tsx']],
  [
    '@topos/plugin-team',
    ['test/surface/collaboration-pane.test.tsx', 'test/surface/team-avatar-wire.test.tsx'],
  ],
];
const filePreview = [
  [
    APP,
    [
      'test/features/file-preview/ui/FilePreviewPane.test.tsx',
      'test/integration/library-preview-overflow.test.ts',
    ],
  ],
];
const antdTheme = [
  [
    APP,
    [
      'test/shared/theme/antd-theme.test.ts',
      'test/shared/theme/antd-static-theme.browser.test.ts',
      'test/shared/theme/brand.test.ts',
      'test/shared/theme/chrome-alignment.browser.test.ts',
      'test/shared/theme/primary-button-contrast.test.ts',
      'test/shared/theme/selected-contrast.test.ts',
      'test/shared/theme/switch-track-contrast.test.ts',
      'test/shared/theme/table-header-radius.test.tsx',
      'test/shared/theme/wallpaper-surfaces.test.ts',
    ],
  ],
  ['@topos/plugin-calendar', ['test/surface/appearance.test.tsx']],
];
const TARGETS = new Map([
  ['shared/ui/PaneTabs.tsx', paneTabs],
  ['shared/ui/pane-tabs.module.css', paneTabs],
  ['shared/file-preview/ui/FilePreviewPane.tsx', filePreview],
  ['shared/file-preview/ui/file-preview-pane.module.css', filePreview],
  ['shared/theme/antd-theme.ts', antdTheme],
  [
    'shared/theme/theme.ts',
    [
      ...antdTheme,
      [
        APP,
        [
          'test/shared/theme/appearance.test.ts',
          'test/shared/theme/skin.test.ts',
          'test/shared/theme/tone-tokens-defined.test.ts',
        ],
      ],
    ],
  ],
]);

export const isSharedUiSource = (file) => file.startsWith(SOURCE) && !file.endsWith('.md');

/** 包级依赖只能说明可能消费共享 UI；按实际组件、样式和消费用例建立关联。 */
export function sharedUiTestsOf(files, workspaces, { validate = false } = {}) {
  const selected = new Map();
  for (const file of files.filter(isSharedUiSource)) {
    const targets = TARGETS.get(file.slice(SOURCE.length));
    if (targets === undefined && validate) {
      throw new Error(
        `共享 UI 文件尚未登记受影响用例：${file}。请补充 shared-ui-test-targets.mjs。`,
      );
    }
    for (const [name, tests] of targets ?? []) {
      const workspace = workspaces.find((item) => item.name === name);
      if (workspace === undefined) {
        if (validate) {
          throw new Error(`共享 UI 登记的消费包不存在：${name}（${file}）。`);
        }
        continue;
      }
      const existing = selected.get(name) ?? new Set();
      for (const test of tests) {
        if (
          validate &&
          workspace.absoluteDirectory &&
          !existsSync(path.join(workspace.absoluteDirectory, test))
        ) {
          throw new Error(`共享 UI 登记的用例不存在：${name}/${test}（${file}）。`);
        }
        existing.add(test);
      }
      selected.set(name, existing);
    }
  }
  return selected;
}
