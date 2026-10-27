/** 输入坞布局与图片主题材质的真浏览器回归；两份样式必须接到同一份行为用例。 */
export const COMPOSER_MATERIAL_TEST_TARGETS = [
  [
    'packages/topos-app/src/features/conversation/ui/composer/app-composer.module.css',
    [
      'test/integration/composer-upload-height.browser.test.ts',
      'test/integration/composer-wallpaper.browser.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/shared/theme/tokens.css',
    [
      'test/shared/theme/tone-tokens-defined.test.ts',
      'test/shared/theme/theme-tokens.test.ts',
      'test/integration/composer-wallpaper.browser.test.ts',
    ],
  ],
];
