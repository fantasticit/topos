/** 分块读取、App 接线与动作装配共同覆盖浏览器附件上传。 */
export const UPLOAD_TEST_TARGETS = [
  [
    'packages/topos-app/src/features/conversation/data/composer/upload-commands.ts',
    [
      'test/features/conversation/data/composer/upload-commands.test.ts',
      'test/integration/composer-attach-wire.test.tsx',
      'test/integration/host-actions.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/ComposerAttach.tsx',
    [
      'test/integration/composer-attach.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
      'test/integration/composer-upload-height.browser.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/app-composer.module.css',
    ['test/integration/composer-upload-height.browser.test.ts'],
  ],
];
